use rusqlite::{Connection, OpenFlags};
use std::collections::HashMap;

pub(super) fn update(activity: &mut HashMap<String, String>) {
    let processes = crate::processes::snapshot();
    if processes.iter().any(|p| {
        matches!(
            p.exe.as_str(),
            "antigravity.exe" | "agy.exe" | "language_server.exe"
        )
    }) {
        if let Some(state) = antigravity_activity() {
            activity.insert("antigravity".into(), state.into());
        }
    }
    #[cfg(windows)]
    let _ = window_activity(&processes, activity);
}

fn antigravity_activity() -> Option<&'static str> {
    let Some(home) = dirs::home_dir() else {
        return None;
    };
    let path = home.join(".gemini/antigravity/conversation_summaries.db");
    let Ok(db) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return None;
    };
    let _ = db.busy_timeout(std::time::Duration::from_millis(100));
    cascade_activity(&db).ok().flatten()
}

fn cascade_activity(db: &Connection) -> rusqlite::Result<Option<&'static str>> {
    // Idle conversations can retain not_fully_idle even after the response finishes.
    db.query_row(
        "SELECT MAX(CASE
         WHEN status IN ('CASCADE_RUN_STATUS_WAITING_FOR_USER','CASCADE_RUN_STATUS_WAITING_FOR_APPROVAL','CASCADE_RUN_STATUS_WAITING_FOR_INPUT') THEN 2
         WHEN status IN ('CASCADE_RUN_STATUS_RUNNING','CASCADE_RUN_STATUS_STREAMING') THEN 1
         ELSE 0 END) FROM conversation_summaries WHERE killed = 0",
        [],
        |row| Ok(match row.get::<_, Option<i32>>(0)? { Some(2) => Some("waiting"), Some(1) => Some("busy"), _ => None }),
    )
}

#[cfg(windows)]
fn window_activity(
    processes: &[crate::processes::Process],
    activity: &mut HashMap<String, String>,
) -> windows::core::Result<()> {
    use std::ptr::{null, null_mut};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::*;
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowExW, GetWindowThreadProcessId};

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let _apartment = Apartment;
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let buttons = automation.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_ButtonControlTypeId.0),
        )?;
        let claude_working = automation.CreateOrCondition(
            &automation
                .CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from("Claude çalışıyor"))?,
            &automation
                .CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from("Claude is working"))?,
        )?;
        let claude_controls = automation.CreateOrCondition(&buttons, &claude_working)?;
        let cache = automation.CreateCacheRequest()?;
        cache.AddProperty(UIA_NamePropertyId)?;
        cache.AddProperty(UIA_IsEnabledPropertyId)?;
        let mut window = null_mut();
        loop {
            window = FindWindowExW(null_mut(), window, null(), null());
            if window.is_null() {
                return Ok(());
            }
            let mut pid = 0;
            GetWindowThreadProcessId(window, &mut pid);
            let provider = match processes
                .iter()
                .find(|p| p.pid == pid)
                .map(|p| p.exe.as_str())
            {
                Some("claude.exe") => "claude",
                Some("codex.exe") => "codex",
                Some("antigravity.exe") => "antigravity",
                _ => continue,
            };
            let Ok(root) = automation.ElementFromHandle(HWND(window)) else {
                continue;
            };
            let controls = if provider == "claude" {
                &claude_controls
            } else {
                &buttons
            };
            let Ok(found) = root.FindAllBuildCache(TreeScope_Descendants, controls, &cache) else {
                continue;
            };
            for i in 0..found.Length()? {
                let Ok(button) = found.GetElement(i) else {
                    continue;
                };
                let Ok(name) = button.CachedName() else {
                    continue;
                };
                if !button.CachedIsEnabled().is_ok_and(|v| v.as_bool()) {
                    continue;
                }
                match name.to_string().trim() {
                    "Allow once"
                    | "Allow this time"
                    | "Approve once"
                    | "Approve"
                    | "Yes, proceed"
                    | "Bir kez izin ver"
                    | "İzin ver"
                    | "Onayla"
                    | "Submit answers"
                    | "Yanıtları gönder" => {
                        activity.insert(provider.into(), "waiting".into());
                    }
                    "Yanıtı durdur" | "Stop response" | "Stop generating" | "Stop generation" => {
                        activity
                            .entry(provider.into())
                            .or_insert_with(|| "busy".into());
                    }
                    "Durdur" | "Stop" | "Claude çalışıyor" | "Claude is working"
                        if provider == "claude" =>
                    {
                        activity
                            .entry(provider.into())
                            .or_insert_with(|| "busy".into());
                    }
                    _ => {}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_and_killed_conversations_do_not_light_the_dot() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE conversation_summaries(status TEXT, killed INTEGER);
            INSERT INTO conversation_summaries VALUES ('CASCADE_RUN_STATUS_IDLE',0),
            ('CASCADE_RUN_STATUS_RUNNING',1);",
        )
        .unwrap();
        assert_eq!(cascade_activity(&db).unwrap(), None);
        db.execute("UPDATE conversation_summaries SET killed=0", [])
            .unwrap();
        assert_eq!(cascade_activity(&db).unwrap(), Some("busy"));
        db.execute(
            "INSERT INTO conversation_summaries VALUES ('CASCADE_RUN_STATUS_WAITING_FOR_INPUT',0)",
            [],
        )
        .unwrap();
        assert_eq!(cascade_activity(&db).unwrap(), Some("waiting"));
    }
}

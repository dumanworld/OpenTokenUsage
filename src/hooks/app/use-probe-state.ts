import { useCallback, useEffect, useRef, useState } from "react"
import type { MetricLine, PluginOutput } from "@/lib/plugin-types"
import type { PluginState } from "@/hooks/app/types"

type UseProbeStateArgs = {
  onProbeResult?: () => void
}

export function geminiOnly(lines: MetricLine[], now: number, previous: MetricLine[] = []): MetricLine[] {
  const visible = lines.filter(line => line.type !== "progress" || ["Session", "Weekly", "Argon Weekly"].includes(line.label))
  if (visible.some(line => line.type === "progress" && line.label === "Weekly")) return visible
  // The legacy model endpoint labels even multi-day Gemini limits as Session.
  // Keep the inferred period when that same reset enters its last five hours.
  return visible.map(line => {
    if (line.type !== "progress" || line.label !== "Session" || !line.resetsAt) return line
    const remaining = Date.parse(line.resetsAt) - now
    const known = previous.some(old => old.type === "progress" && old.label === "Weekly" && old.resetsAt === line.resetsAt)
    const week = 7 * 24 * 3_600_000
    return remaining > 0 && remaining <= week && (remaining > 5 * 3_600_000 || known)
      ? { ...line, label: "Weekly", periodDurationMs: week }
      : line
  })
}

export function useProbeState({ onProbeResult }: UseProbeStateArgs) {
  const [pluginStates, setPluginStates] = useState<Record<string, PluginState>>({})

  const pluginStatesRef = useRef(pluginStates)
  useEffect(() => {
    pluginStatesRef.current = pluginStates
  }, [pluginStates])

  const manualRefreshIdsRef = useRef<Set<string>>(new Set())

  const updatePluginStates = useCallback(
    (
      updater: (
        previousStates: Record<string, PluginState>
      ) => Record<string, PluginState>
    ) => {
      const nextStates = updater(pluginStatesRef.current)
      pluginStatesRef.current = nextStates
      setPluginStates(nextStates)
    },
    []
  )

  const getErrorMessage = useCallback((output: PluginOutput) => {
    if (output.lines.length !== 1) return null
    const line = output.lines[0]
    if (line.type === "badge" && line.label === "Error") {
      return line.text || "Couldn't update data. Try again?"
    }
    return null
  }, [])

  const setLoadingForPlugins = useCallback((ids: string[]) => {
    updatePluginStates((prev) => {
      const next = { ...prev }
      for (const id of ids) {
        const existing = prev[id]
        next[id] = {
          data: existing?.data ?? null,
          loading: true,
          error: null,
          lastManualRefreshAt: existing?.lastManualRefreshAt ?? null,
          lastUpdatedAt: existing?.lastUpdatedAt ?? null,
        }
      }
      return next
    })
  }, [updatePluginStates])

  const setErrorForPlugins = useCallback((ids: string[], error: string) => {
    updatePluginStates((prev) => {
      const next = { ...prev }
      for (const id of ids) {
        const existing = prev[id]
        next[id] = {
          data: existing?.data ?? null,
          loading: false,
          error,
          lastManualRefreshAt: existing?.lastManualRefreshAt ?? null,
          lastUpdatedAt: existing?.lastUpdatedAt ?? null,
        }
      }
      return next
    })
  }, [updatePluginStates])

  const handleProbeResult = useCallback(
    (output: PluginOutput) => {
      const errorMessage = getErrorMessage(output)
      const isManual = manualRefreshIdsRef.current.has(output.providerId)
      if (isManual) {
        manualRefreshIdsRef.current.delete(output.providerId)
      }

      const now = Date.now()
      updatePluginStates((prev) => {
        const existing = prev[output.providerId]
        const data = output.providerId === "antigravity"
          ? { ...output, lines: geminiOnly(output.lines, output.staleSince ?? now, existing?.data?.lines) }
          : output
        return {
          ...prev,
          [output.providerId]: {
            data: errorMessage ? (existing?.data ?? null) : data,
            loading: false,
            error: errorMessage,
            lastManualRefreshAt: !errorMessage && isManual
              ? now
              : existing?.lastManualRefreshAt ?? null,
            lastUpdatedAt: errorMessage ? (existing?.lastUpdatedAt ?? null) : (output.staleSince ?? now),
          },
        }
      })

      onProbeResult?.()
    },
    [getErrorMessage, onProbeResult, updatePluginStates]
  )

  return {
    pluginStates,
    pluginStatesRef,
    manualRefreshIdsRef,
    setLoadingForPlugins,
    setErrorForPlugins,
    handleProbeResult,
  }
}

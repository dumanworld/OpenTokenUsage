import { expect, it } from "vitest"
import { activityDots } from "./use-agent-activity"

it("expires completion independently and immediately shows renewed activity", () => {
  const times = new Map<string, number>()
  expect(activityDots({}, times, 0)).toEqual({})
  activityDots({ claude: "busy", codex: "waiting" }, times, 1000)
  expect(activityDots({}, times, 5000)).toEqual({ claude: "done", codex: "done" })
  expect(activityDots({ codex: "busy" }, times, 34999)).toEqual({ claude: "done", codex: "busy" })
  expect(activityDots({ codex: "waiting" }, times, 35000)).toEqual({ codex: "waiting" })
})

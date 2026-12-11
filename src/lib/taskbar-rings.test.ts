import { describe, expect, it } from "vitest"
import type { MetricLine } from "./plugin-types"
import { drawTaskbarRings, ringRemaining } from "./taskbar-rings"
import { geminiOnly } from "../hooks/app/use-probe-state"

const hours = 3_600_000
const progress = (label: string, period: number, used: number): MetricLine => ({
  type: "progress", label, periodDurationMs: period * hours, used, limit: 100, format: { kind: "percent" },
})
const meta = { id: "test", name: "Test", lines: [], links: [], iconUrl: "logo", primaryCandidates: ["Session"] }

describe("split taskbar rings", () => {
  it("empties both halves from the top while keeping the fill anchored at the bottom", () => {
    const { svg } = drawTaskbarRings([{ meta, lines: [progress("Session", 5, 50), progress("Weekly", 168, 50)] }], false, 1)
    const arcs = [...svg.matchAll(/<path d="M [\d.]+ ([\d.]+) A [^"]+ ([\d.]+)"/g)]
    expect(arcs.map(([, startY, endY]) => [Number(startY), Number(endY)])).toEqual([
      [10.288, 30.918], [22.005, 30.918], [10.288, 30.918], [22.005, 30.918],
    ])
  })
  it("never substitutes third-party or Argon limits for Gemini", () => {
    const other = [progress("Claude", 5, 0), progress("Claude Weekly", 168, 100), progress("Argon Weekly", 168, 30)]
    const draw = (lines: MetricLine[]) => drawTaskbarRings([{ meta: { ...meta, id: "antigravity" }, lines }], false, 1).svg
    expect(draw(other)).toBe(draw([]))
    const both = [progress("Session", 5, 40), progress("Weekly", 168, 70)]
    expect(draw([...other, ...both])).toBe(draw(both))
    expect(geminiOnly([...both, ...other.slice(0, 2)], 0)).toEqual(both)
  })
  it("keeps a multi-day Gemini reset weekly through its final hours", () => {
    const lines = [{ ...progress("Session", 5, 99), resetsAt: new Date(72 * hours).toISOString() }]
    const weekly = geminiOnly(lines, 0)
    expect(weekly[0]).toMatchObject({ label: "Weekly", periodDurationMs: 168 * hours, used: 99 })
    expect(geminiOnly(lines, 71 * hours, weekly)).toEqual(weekly)
    expect(geminiOnly(lines, 71 * hours)).toEqual(lines)
  })
  it("shows the status arc in the top gap, including gray when idle", () => {
    const item = { meta, lines: [] }
    const { svg } = drawTaskbarRings([{ ...item, activity: "busy" }, { ...item, activity: "waiting" }, { ...item, activity: "done" }, item], false, 1)
    const arc = 'd="M18.279 9.135 A11 11 0 0 1 21.721 9.135"'
    for (const color of ["#6CCB5F", "#FFA640", "#62B5FF"]) expect(svg).toContain(`${arc} stroke="${color}" opacity="1"`)
    expect(svg).toContain(`${arc} stroke="currentColor" opacity="0.32"`)
    expect(drawTaskbarRings([item], false, 1, false).svg).not.toContain(arc)
  })
  it("uses the provider-wide quota when it also reports a model quota", () => {
    const lines = [progress("Claude", 5, 95), progress("Session", 5, 8), progress("Weekly", 168, 72)]
    expect(ringRemaining(lines, 5 * hours, ["Session"])).toBe(.92)
    expect(ringRemaining(lines, 168 * hours, ["Weekly"])).toBe(.28)
  })
  it("distinguishes zero usage from an unavailable window", () => {
    const { svg } = drawTaskbarRings([{ meta, lines: [progress("Session", 5, 0)] }], false, 1)
    expect(svg.match(/stroke-dasharray/g)).toHaveLength(1)
    expect(svg).not.toMatch(/<text/)
    expect(svg.match(/<path d="M /g)).toHaveLength(3)
    const session = svg.match(/<g opacity="1"[^>]*><path d="([^"]+)"[^>]*\/><path d="([^"]+)"/)
    expect(session?.[1]).toBeTruthy()
    expect(session?.[2]).toBe(session?.[1])
  })
  it("keeps both arcs and their centered logo together across DPI scales", () => {
    const item = { meta, lines: [progress("Session", 5, 24), progress("Weekly", 168, 72)] }
    const { svg, width, height } = drawTaskbarRings([item, item], true, 1.5)
    expect([width, height]).toEqual([120, 60])
    expect(svg.match(/<image /g)).toHaveLength(2)
    expect(svg.match(/<path d="M /g)).toHaveLength(8)
    expect(svg).not.toMatch(/stroke-dasharray|NaN|<text/)
  })
  it("empties both arcs and dims the session track when the weekly quota is exhausted", () => {
    const { svg } = drawTaskbarRings([{ meta, lines: [progress("Session", 5, 0), progress("Weekly", 168, 100)] }], false, 1)
    expect(svg).toContain('<g opacity="0.24" stroke="currentColor"')
    expect(svg.match(/<path d="M /g)).toHaveLength(2)
    expect(ringRemaining([progress("Weekly", 168, 120)], 168 * hours, [])).toBe(0)
  })
})

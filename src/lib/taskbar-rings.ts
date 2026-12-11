import type { MetricLine, PluginMeta } from "./plugin-types"
import { ACTIVITY_COLORS, type AgentActivity } from "./taskbar-strip"
import codexLogo from "../../plugins/codex/icon.svg?raw"
import claudeLogo from "../../plugins/claude/icon.svg?raw"

const FIVE_HOURS = 5 * 60 * 60 * 1000
const WEEK = 7 * 24 * 60 * 60 * 1000
const RING_RADIUS = 11
const LOGO_SIZE = 14
const LOGO_OFFSET = (40 - LOGO_SIZE) / 2
const TRACK_OPACITY = 0.32
const CODEX_PATH = codexLogo.match(/<path\b[^>]*\bd="([^"]+)"/)?.[1]
const CLAUDE_PATH = claudeLogo.match(/<path\b[^>]*\bd="([^"]+)"/)?.[1]
type Progress = Extract<MetricLine, { type: "progress" }>

export function ringRemaining(lines: MetricLine[], duration: number, preferred: string[]) {
  const matches = lines.filter((line): line is Progress =>
    line.type === "progress" && line.periodDurationMs === duration &&
    Number.isFinite(line.used) && Number.isFinite(line.limit) && line.limit > 0
  )
  const line = preferred.map(label => matches.find(entry => entry.label === label)).find(Boolean) ?? matches[0]
  return line ? Math.max(0, Math.min(1, (line.limit - line.used) / line.limit)) : undefined
}

function halfRing(left: boolean, fraction: number | undefined, dimmed = false) {
  // Leave room at the top for the status arc. Keep the fill anchored at the bottom.
  const sign = left ? -1 : 1
  const point = (share: number) => {
    const angle = (28 + 145 * share) * Math.PI / 180
    return `${(20 + sign * RING_RADIUS * Math.sin(angle)).toFixed(3)} ${(20 - RING_RADIUS * Math.cos(angle)).toFixed(3)}`
  }
  const path = (share: number) => `M ${point(1 - share)} A ${RING_RADIUS} ${RING_RADIUS} 0 0 ${left ? 0 : 1} ${point(1)}`
  const track = `<path d="${path(1)}" opacity="${TRACK_OPACITY}"${fraction === undefined ? ' stroke-dasharray="1 4"' : ""}/>`
  const fill = fraction ? `<path d="${path(fraction)}"/>` : ""
  return `<g opacity="${dimmed ? 0.24 : 1}" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none">${track}${fill}</g>`
}

export type RingItem = { meta: PluginMeta; lines: MetricLine[]; activity?: AgentActivity }

export function drawTaskbarRings(items: RingItem[], light: boolean, scale: number, showActivity = true) {
  const logicalWidth = Math.max(1, items.length * 40)
  const width = Math.max(1, Math.round(logicalWidth * scale))
  const height = Math.max(1, Math.round(40 * scale))
  const parts = items.map(({ meta, lines, activity }, index) => {
    const gemini = meta.id === "antigravity"
    const session = ringRemaining(gemini ? lines.filter(l => l.label === "Session") : lines, FIVE_HOURS, ["Session", ...meta.primaryCandidates])
    const weekly = ringRemaining(gemini ? lines.filter(l => l.label === "Weekly") : lines, WEEK, ["Weekly", ...(meta.weeklyCandidate ? [meta.weeklyCandidate] : [])])
    const weeklyExhausted = weekly === 0
    const statusColor = activity ? ACTIVITY_COLORS[activity][light ? "light" : "dark"] : "currentColor"
    const logoBox = `x="${LOGO_OFFSET}" y="${LOGO_OFFSET}" width="${LOGO_SIZE}" height="${LOGO_SIZE}"`
    let logo = `<mask id="logo${index}" maskUnits="userSpaceOnUse" ${logoBox} style="mask-type:alpha"><image href="${meta.iconUrl}" ${logoBox}/></mask><rect ${logoBox} fill="currentColor" mask="url(#logo${index})"/>`
    if (gemini) {
      logo = `<svg ${logoBox} viewBox="0 0 18 18"><path fill="currentColor" d="M9 0 A9 9 0 0 0 18 9 A9 9 0 0 0 9 18 A9 9 0 0 0 0 9 A9 9 0 0 0 9 0Z"/></svg>`
    } else if (meta.id === "claude" && CLAUDE_PATH) {
      logo = `<svg ${logoBox} viewBox="6 6 88 88"><path d="${CLAUDE_PATH}" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>`
    } else if ((meta.id === "codex" || meta.id === "chatgpt") && CODEX_PATH) {
      // Keep the knot's narrow gaps open by adding only a small outline to the original path.
      logo = `<svg ${logoBox} viewBox="6 6 88 88"><path d="${CODEX_PATH}" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`
    }
    return `<g color="${light ? "#232323" : "#f2f2f2"}" transform="translate(${index * 40} 0)">
      ${halfRing(true, weeklyExhausted ? 0 : session, weeklyExhausted)}
      ${halfRing(false, weekly)}
      ${logo}
      ${showActivity ? `<path d="M18.279 9.135 A11 11 0 0 1 21.721 9.135" stroke="${statusColor}" opacity="${activity ? 1 : TRACK_OPACITY}" stroke-width="2" stroke-linecap="round" fill="none"/>` : ""}
    </g>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${logicalWidth} 40"><rect width="100%" height="100%" fill="black" fill-opacity=".004"/>${parts.join("")}</svg>`
  return { svg, width, height }
}

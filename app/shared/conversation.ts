import { t } from "./i18n"
import { segmentLabel, type Meeting, type TranscriptSegment } from "./types"

/** Speaker labels stay English as data (the model and saved meetings read them); translate them on screen. */
export function speakerText(label: string): string {
  const numbered = label.match(/^Speaker (\d+)$/)
  return numbered ? t("Speaker {n}", { n: numbered[1] }) : t(label)
}

/**
 * A conversation as plain text, the way the panel shows it: one line per turn, "Speaker 1: …" with the names in the
 * interface language. Consecutive lines from the same voice join into one turn.
 */
export function conversationText(segments: Pick<TranscriptSegment, "text" | "speaker" | "channel">[]): string {
  const lines: string[] = []
  let current: string | undefined
  for (const s of segments) {
    const text = s.text.trim()
    if (!text) continue
    const label = speakerText(segmentLabel(s) || "Them")
    if (label === current) lines[lines.length - 1] += ` ${text}`
    else {
      current = label
      lines.push(t("{speaker}: {text}", { speaker: label, text }))
    }
  }
  return lines.join("\n")
}

/** What the transcript's Copy button copies: the conversation going on, else the last one saved. */
export function conversationToCopy(
  current: Pick<TranscriptSegment, "text" | "speaker" | "channel">[],
  meetings: Pick<Meeting, "startTime" | "transcript" | "fullTranscriptText">[]
): string {
  if (current.length > 0) return conversationText(current)
  const last = meetings.reduce<(typeof meetings)[number] | null>((a, m) => (!a || m.startTime > a.startTime ? m : a), null)
  return last ? conversationText(last.transcript) || last.fullTranscriptText.trim() : ""
}

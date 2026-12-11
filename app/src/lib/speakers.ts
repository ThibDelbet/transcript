import { segmentLabel, type Channel } from "@shared/types"
import { t } from "@shared/i18n"

/** How a speaker shows: name, and the colour that follows them through the answers and the transcript. */
export interface SpeakerTone {
  label: string
  dot: string
  text: string
  bar: string
}

/** The voices of the system audio, in the order they were first heard. */
const VOICES = [
  { dot: "bg-cyan-300", text: "text-cyan-200", bar: "border-l-cyan-300/70" },
  { dot: "bg-violet-300", text: "text-violet-200", bar: "border-l-violet-300/70" },
  { dot: "bg-amber-300", text: "text-amber-200", bar: "border-l-amber-300/70" },
  { dot: "bg-pink-300", text: "text-pink-200", bar: "border-l-pink-300/70" }
]
const YOU = { dot: "bg-emerald-300", text: "text-emerald-200", bar: "border-l-emerald-300/70" }
const OTHER = { dot: "bg-slate-400", text: "text-slate-300", bar: "border-l-slate-400/60" }

/** Speaker labels stay English as data (the model and saved meetings read them); translate them on screen. */
export function speakerText(label: string): string {
  const numbered = label.match(/^Speaker (\d+)$/)
  return numbered ? t("Speaker {n}", { n: numbered[1] }) : t(label)
}

export function speakerTone(who: { channel?: Channel | null; speaker: number | null }): SpeakerTone {
  const label = speakerText(segmentLabel(who) || "Them")
  if (who.channel === "you") return { label, ...YOU }
  if (who.speaker !== null) return { label, ...VOICES[who.speaker % VOICES.length] }
  return { label, ...OTHER }
}

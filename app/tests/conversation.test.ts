import { afterEach, describe, expect, it } from "vitest"
import { conversationText, conversationToCopy } from "../shared/conversation"
import { setLocale } from "../shared/i18n"

const said = [
  { text: "Thanks for joining us.", speaker: 0, channel: "them" as const },
  { text: "How would you scale the database?", speaker: 0, channel: "them" as const },
  { text: "  ", speaker: 1, channel: "them" as const },
  { text: "First I would measure.", speaker: null, channel: "you" as const },
  { text: "Great answer.", speaker: 1, channel: "them" as const },
  { text: "Without a known voice.", speaker: null, channel: null }
]

afterEach(() => setLocale("en"))

describe("conversationText", () => {
  it("writes one line per turn, with who spoke", () => {
    expect(conversationText(said)).toBe(
      [
        "Speaker 1: Thanks for joining us. How would you scale the database?",
        "You: First I would measure.",
        "Speaker 2: Great answer.",
        "Them: Without a known voice."
      ].join("\n")
    )
  })

  it("names the speakers in the interface language", () => {
    setLocale("fr")
    expect(conversationText(said.slice(0, 4)).split("\n")).toEqual([
      "Intervenant 1 : Thanks for joining us. How would you scale the database?",
      "Vous : First I would measure."
    ])
  })

  it("has nothing to say about nothing", () => {
    expect(conversationText([])).toBe("")
  })
})

describe("conversationToCopy", () => {
  const meeting = (startTime: number, text: string, fullTranscriptText = "") => ({
    startTime,
    transcript: text ? [{ text, speaker: 0, channel: "them" as const, timestamp: startTime, confidence: 1 }] : [],
    fullTranscriptText
  })

  it("copies the conversation going on, else the last one saved", () => {
    const saved = [meeting(1000, "Older meeting."), meeting(3000, "Last meeting."), meeting(2000, "Middle meeting.")]
    expect(conversationToCopy(said.slice(3, 4), saved)).toBe("You: First I would measure.")
    expect(conversationToCopy([], saved)).toBe("Speaker 1: Last meeting.")
  })

  it("falls back on a saved meeting's plain text, and has nothing to copy without any", () => {
    expect(conversationToCopy([], [meeting(1000, "", "  An old meeting kept as plain text.  ")])).toBe("An old meeting kept as plain text.")
    expect(conversationToCopy([], [])).toBe("")
  })
})

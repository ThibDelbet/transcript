import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { EventEmitter } from "node:events"
import { afterEach, describe, expect, it, vi } from "vitest"
import { echoShare, RecordingSession, SOFT_PAUSE_MS, type TranscriptionSocket } from "../electron/services/session"
import type { Channel, Utterance } from "../shared/types"
import { SettingsStore } from "../electron/services/settings"
import { MeetingStore } from "../electron/services/meetings"
import type { ReportGenerator } from "../electron/services/reports"

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

/** A transcription engine that opens when told to (`open()`), or at once. */
class FakeSocket extends EventEmitter implements TranscriptionSocket {
  isOpen = false
  closed = false
  private release: (() => void) | null = null
  constructor(readonly language: string, private readonly manual: boolean) {
    super()
  }
  connect(): Promise<void> {
    if (!this.manual) {
      this.isOpen = true
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      this.release = () => {
        this.isOpen = true
        resolve()
      }
    })
  }
  open(): void {
    this.release?.()
  }
  sendAudio(): void {}
  close(): void {
    this.closed = true
    this.isOpen = false
  }
  say(text: string, channel: Channel = "them"): void {
    this.emit("transcript", { text, isFinal: true, speechFinal: true, confidence: 1, speaker: null, channel })
  }
  /** The engine's live text for the utterance still being spoken. */
  hear(text: string, opts: { isFinal?: boolean; channel?: Channel } = {}): void {
    this.emit("transcript", { text, isFinal: opts.isFinal === true, speechFinal: false, confidence: 1, speaker: null, channel: opts.channel ?? "them" })
  }
}

function setup(opts: { manual?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtx-session-"))
  dirs.push(dir)
  const settings = new SettingsStore(path.join(dir, "settings.json"))
  const sockets: FakeSocket[] = []
  let discarded = 0
  const finished: string[] = []
  const session = new RecordingSession({
    settings,
    meetings: new MeetingStore(path.join(dir, "meetings.json")),
    reports: { generate: async () => null } as unknown as ReportGenerator,
    createSocket: (language) => {
      const socket = new FakeSocket(language, opts.manual === true && sockets.length === 0)
      sockets.push(socket)
      return socket
    },
    onFinished: (m) => finished.push(m.fullTranscriptText),
    onDiscarded: () => discarded++
  })
  settings.onChange(() => session.syncEngine())
  return { settings, session, sockets, finished, discarded: () => discarded }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** A real case: the interviewer on the system audio, and the MacBook microphone hearing it through the speakers. */
const THEM_PHP =
  "Les codes propres, et cetera euh, si on ouvre un petit peu plus le débat sur le métier euh P H P euh, c'est quoi, selon toi, euh les qualités indispensables d'un bon développeur, un ingénieur en développement P H P?"
const YOU_ECHO = "C'est quoi selon toi, c'est quelqu'un qui est indispensable, c'est un bon développeur, un ingénieur en développant"

describe("RecordingSession", () => {
  it("switches the meeting language mid-session and keeps the transcript so far", async () => {
    const { settings, session, sockets } = setup()
    await session.start()
    sockets[0].say("Hello everyone.")
    settings.update({ audioLanguage: "ru" })
    await tick()
    expect(sockets.map((s) => s.language)).toEqual(["fr", "ru"])
    expect(sockets[0].closed).toBe(true)
    sockets[1].say("Привет всем.")
    const meeting = await session.finish()
    expect(meeting?.transcript.map((s) => s.text)).toEqual(["Hello everyone.", "Привет всем."])
    expect(meeting?.language).toBe("ru")
  })

  it("leaves the engine alone when something else changes", async () => {
    const { settings, session, sockets } = setup()
    await session.start()
    settings.update({ suggestions: true, answerLength: "short" })
    await tick()
    expect(sockets).toHaveLength(1)
    session.cancel()
  })

  it("applies a language picked while the engine was still starting", async () => {
    const { settings, session, sockets } = setup({ manual: true })
    const started = session.start()
    settings.update({ audioLanguage: "de" })
    await tick()
    expect(sockets).toHaveLength(1)
    sockets[0].open()
    await started
    await tick()
    expect(sockets.map((s) => s.language)).toEqual(["fr", "de"])
    session.cancel()
  })

  it("does not open an engine when idle", async () => {
    const { settings, sockets } = setup()
    settings.update({ audioLanguage: "fr" })
    await tick()
    expect(sockets).toHaveLength(0)
  })

  it("offers the transcript so far as a draft while listening, and nothing when idle", async () => {
    const { session, sockets } = setup()
    expect(session.draft()).toBeNull()
    await session.start()
    expect(session.draft()).toBeNull()
    sockets[0].say("First point.")
    sockets[0].say("Second point.")
    const draft = session.draft()
    expect(draft?.transcript).toHaveLength(2)
    expect(draft?.fullTranscriptText).toBe("Them: First point. Second point.")
    await session.finish()
    expect(session.draft()).toBeNull()
  })

  it("signals a pause mid-utterance once the words stop, not for a punctuation-only revision", async () => {
    vi.useFakeTimers()
    try {
      const { session, sockets } = setup()
      await session.start()
      const pauses: string[] = []
      session.on("pause", (u) => pauses.push(u.text))
      sockets[0].hear("c'est quoi selon toi les qualités")
      vi.advanceTimersByTime(SOFT_PAUSE_MS - 100)
      sockets[0].hear("c'est quoi selon toi les qualités d'un bon développeur")
      vi.advanceTimersByTime(SOFT_PAUSE_MS - 100)
      expect(pauses).toEqual([])
      // The engine adds a comma during the silence: same words, so the pause comes on time, with the new text.
      sockets[0].hear("c'est quoi selon toi les qualités d'un bon développeur,")
      vi.advanceTimersByTime(100)
      expect(pauses).toEqual(["c'est quoi selon toi les qualités d'un bon développeur,"])
      // Once the utterance ends, nothing is pending for it any more.
      sockets[0].hear("c'est quoi selon toi les qualités d'un bon développeur, un ingénieur PHP")
      sockets[0].say("C'est quoi selon toi les qualités d'un bon développeur, un ingénieur PHP ?")
      vi.advanceTimersByTime(SOFT_PAUSE_MS * 2)
      expect(pauses).toHaveLength(1)
      session.cancel()
    } finally {
      vi.useRealTimers()
    }
  })

  it("gives a pause the whole utterance so far, segments already closed included", async () => {
    vi.useFakeTimers()
    try {
      const { session, sockets } = setup()
      await session.start()
      const pauses: string[] = []
      session.on("pause", (u) => pauses.push(u.text))
      sockets[0].hear("Sur le métier PHP,", { isFinal: true })
      sockets[0].hear("c'est quoi les qualités d'un bon développeur")
      vi.advanceTimersByTime(SOFT_PAUSE_MS)
      expect(pauses).toEqual(["Sur le métier PHP, c'est quoi les qualités d'un bon développeur"])
      session.cancel()
      sockets[0].hear("after the session")
      vi.advanceTimersByTime(SOFT_PAUSE_MS)
      expect(pauses).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("marks microphone text that repeats the system audio as an echo", async () => {
    const { session, sockets } = setup()
    await session.start()
    const heard: Utterance[] = []
    session.on("utterance", (u) => heard.push(u))
    sockets[0].say(THEM_PHP)
    sockets[0].say(YOU_ECHO, "you")
    sockets[0].say("Pour moi, la première qualité c'est la rigueur sur la qualité du code.", "you")
    expect(heard.map((u) => [u.channel, u.echo])).toEqual([
      ["them", false],
      ["you", true],
      ["you", false]
    ])
    session.cancel()
  })

  it("marks a microphone pause as an echo while the system channel is still saying it", async () => {
    vi.useFakeTimers()
    try {
      const { session, sockets } = setup()
      await session.start()
      const pauses: Utterance[] = []
      session.on("pause", (u) => pauses.push(u))
      sockets[0].hear(THEM_PHP)
      sockets[0].hear(YOU_ECHO, { channel: "you" })
      vi.advanceTimersByTime(SOFT_PAUSE_MS)
      expect(pauses.map((u) => [u.channel, u.echo])).toEqual([
        ["them", false],
        ["you", true]
      ])
      session.cancel()
    } finally {
      vi.useRealTimers()
    }
  })

  it("tells main about a discard, not about a finish or an idle cancel", async () => {
    const { session, sockets, finished, discarded } = setup()
    session.cancel()
    expect(discarded()).toBe(0)
    await session.start()
    sockets[0].say("Keep this.")
    await session.finish()
    expect(finished).toEqual(["Them: Keep this."])
    expect(discarded()).toBe(0)
    await session.start()
    sockets[1].say("Throw this away.")
    session.cancel()
    expect(discarded()).toBe(1)
    expect(finished).toHaveLength(1)
  })
})

describe("transcript labels", () => {
  it("numbers the voices of the system audio once they are told apart, and keeps You for the microphone", async () => {
    const { segmentLabel } = await import("../shared/types")
    const { formatTranscript } = await import("../electron/services/session")
    expect(segmentLabel({ channel: "them", speaker: 1 })).toBe("Speaker 2")
    expect(segmentLabel({ channel: "them", speaker: null })).toBe("Them")
    expect(segmentLabel({ channel: "you", speaker: 0 })).toBe("You")
    const seg = (text: string, channel: "you" | "them", speaker: number | null) => ({ text, timestamp: 0, confidence: 1, speaker, channel })
    expect(formatTranscript([seg("La question ?", "them", 0), seg("La réponse.", "them", 1), seg("Ma réponse.", "you", null)])).toBe(
      "Speaker 1: La question ?\nSpeaker 2: La réponse.\nYou: Ma réponse."
    )
  })
})

describe("echoShare", () => {
  it("sees the same speech through two transcriptions, and not an answer to it", () => {
    expect(echoShare(YOU_ECHO, THEM_PHP)).toBeGreaterThanOrEqual(0.6)
    expect(echoShare("Pour moi, la première qualité c'est la rigueur sur la qualité du code.", THEM_PHP)).toBeLessThan(0.6)
    expect(echoShare("Oui, d'accord.", THEM_PHP)).toBe(0)
  })
})

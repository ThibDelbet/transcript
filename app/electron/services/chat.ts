import { EventEmitter } from "node:events"
import { ANSWER_FORMAT, ANSWER_LENGTHS, segmentLabel, type ChatMessage, type HeardFrom, type Prompt, type ScreenshotResult, type Settings, type Utterance } from "../../shared/types"
import type { Capture } from "./capture"
import { describeError, type Llm, type LlmMessage } from "./llm"
import type { RecordingSession } from "./session"
import type { SettingsStore } from "./settings"
import { t } from "../../shared/i18n"

interface Deps {
  settings: SettingsStore
  llm: Llm
  session: RecordingSession
  capture: () => Promise<Capture>
  /** Hide / restore the app's own windows around a capture when they are not content-protected. */
  hideForCapture?: () => () => void
}

/** What an early answer covered: the utterance of `channel` as it stood, and the message that showed it. */
interface AnsweredRecord {
  channel: string
  text: string
  at: number
  consumed: boolean
  heardId: string | null
}

const MAX_HISTORY = 40
const HISTORY_IN_PROMPT = 12
const TRANSCRIPT_IN_PROMPT = 4000
/** Utterances shorter than this (letters and digits) are never sent: "ok", "да", "yeah". */
const AUTO_ANSWER_MIN_LETTERS = 4
/** A pause mid-utterance is checked for a finished question only when this many words are new since the last answer. */
const EARLY_MIN_WORDS = 3
/** How long what an early answer covered is remembered, to leave it out of the utterances that repeat it. */
const ANSWERED_TTL_MS = 30_000
const ANSWER_IT = "answer it directly: give the answer itself, ready to say out loud, never advice about how to answer"

const SCREENSHOT_PROMPT =
  "This is the user's current screen. Describe what matters and help with it: if it shows a question or a task, " +
  "answer or solve it directly; if it shows code, explain or fix it; otherwise summarize what is on screen briefly."

/**
 * Conversation state lives here, in the main process, so every window sees
 * the same history and the LLM context is assembled in one place.
 *
 * Events: "message" (ChatMessage), "updated" (ChatMessage), "chunk" ({id,text}), "busy" (boolean), "cleared",
 *         "auto-answer" (ChatMessage)
 */
export class ChatService extends EventEmitter {
  private history: ChatMessage[] = []
  /** A visible reply or screen analysis is in flight: the UI shows it and user actions wait for it. */
  private busy = false
  /**
   * An auto-answer check still deciding whether to answer. Invisible; a user action cancels it.
   * An `early` one checks a pause in the middle of an utterance (see earlyAnswer).
   */
  private probe: { superseded: boolean; early: boolean } | null = null
  private draining = false
  /**
   * Utterances waiting to be checked; joined, so a question split by a pause stays whole. `followUp`: it only
   * goes on after a question an early answer already covered.
   */
  private queued: { text: string; followUp: boolean; from: HeardFrom }[] = []
  /**
   * What early answers covered: per channel, the utterance as it stood when they started, and the message
   * showing it (its asker is filled in once the utterance's voice is known).
   */
  private answered: AnsweredRecord[] = []
  /** Per channel, the words of the last pause checked, so the same words are never checked twice. */
  private checked = new Map<string, string>()
  /**
   * Per channel, the speaker whose question an early answer covered (when the system audio is split by
   * voice). What other voices say next follows that question, until its speaker talks again.
   */
  private askedBy = new Map<string, number>()

  constructor(private readonly deps: Deps) {
    super()
  }

  /** A visible reply or screen analysis is running; new asks are ignored until it ends. */
  get isBusy(): boolean {
    return this.busy
  }

  getHistory(): ChatMessage[] {
    return [...this.history]
  }

  clear(): void {
    this.history = []
    this.emit("cleared")
  }

  /** `prompt`, when given, is what the model gets while chat shows `text` (quick actions). */
  async send(text: string, opts: { prompt?: string } = {}): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed || this.busy) return
    this.supersedeProbe()
    this.push({ role: "user", kind: "text", text: trimmed })
    await this.reply(opts.prompt?.trim() || trimmed, "text")
    this.drainSoon()
  }

  /**
   * Hands-free answering, called for every finished utterance while listening. The model
   * decides whether it calls for an answer ("questions" mode) and answers in the same call;
   * when it does not, nothing appears in chat. "always" answers every utterance, the user's own
   * speech (microphone channel) included; in "questions" mode the user's speech is context only.
   * When an early answer (earlyAnswer) already covered the start of the utterance, only the rest is
   * left, and it gets an answer only if it asks something new.
   */
  async autoAnswer(utterance: Utterance): Promise<void> {
    const mode = this.deps.settings.get().autoAnswer
    if (mode === "off") return
    const key = utterance.channel ?? "all"
    this.checked.delete(key)
    // An early answer may have covered its start already: only what came after is still to answer.
    const { rest, covered, record } = this.unanswered(utterance.text.trim(), key, true)
    // The early answer's question was heard before its voice was known: now it is.
    if (record?.heardId && record.channel === key && utterance.speaker !== null) this.nameAsker(record.heardId, utterance)
    const followUp = this.followsAnswered(key, utterance.speaker, covered)
    // The microphone hearing the speakers: that speech is answered from the system channel.
    if (utterance.echo) return
    if (utterance.channel === "you" && mode !== "always") return
    if (letterCount(rest) < AUTO_ANSWER_MIN_LETTERS) return
    // An early check still deciding gives way: this utterance holds everything it was looking at.
    if (this.probe?.early) this.supersedeProbe()
    this.queued.push({ text: rest, followUp, from: fromOf(utterance) })
    await this.drain()
  }

  /**
   * A pause in the middle of an utterance (RecordingSession "pause"). When what was said so far already holds
   * a whole question, it is answered now, not when the speaker stops: that can be much later when they go
   * straight on. Runs only when nothing else does, for text that may be a question; the model decides whether
   * it is finished. The utterance's final text then only brings what came after the part answered.
   */
  async earlyAnswer(heard: Utterance): Promise<void> {
    const mode = this.deps.settings.get().autoAnswer
    if (mode === "off") return
    if (heard.echo || (heard.channel === "you" && mode !== "always")) return
    if (this.busy || this.probe || this.draining || this.queued.length > 0) return
    const key = heard.channel ?? "all"
    const text = heard.text.trim()
    const { rest, covered } = this.unanswered(text, key, false)
    const words = wordsOf(rest)
    if (words.length < EARLY_MIN_WORDS || !mayBeQuestion(rest)) return
    if (this.checked.get(key) === words.join(" ")) return
    this.checked.set(key, words.join(" "))
    // After a part already answered, only a new question counts: not the end of the one answered.
    const ask = covered
      ? `Heard in the meeting right after the question already answered above, the speaker may still be talking: "${rest}"\n\n` +
        `If this already holds a new, complete question or request for the user, ${ANSWER_IT}. ` +
        `If it only goes on with, rephrases or repeats what was already answered, is not finished yet, or calls for no reply, reply with exactly ${SKIP_TOKEN} and nothing else.`
      : `Heard in the meeting so far, the speaker may still be talking: "${rest}"\n\n` +
        `If this already holds a complete question or request for the user, even if more words may follow, ${ANSWER_IT}. ` +
        `If the question is not finished yet, or there is none, reply with exactly ${SKIP_TOKEN} and nothing else.`
    const message = await this.reply(ask, "auto", {
      heard: rest,
      from: fromOf(heard),
      gate: true,
      early: true,
      onCommit: (heardId) => this.answered.push({ channel: key, text, at: Date.now(), consumed: false, heardId })
    })
    if (message) this.emit("auto-answer", message)
    this.drainSoon()
  }

  /** "Answer now": the last thing heard, always answered. */
  async answerLast(): Promise<boolean> {
    const last = this.deps.session.getLastUtterance()
    if (!last || this.busy) return false
    this.supersedeProbe()
    await this.answerUtterance(last.text.trim(), false, false, fromOf(last))
    this.drainSoon()
    return true
  }

  async screenshot(prompt?: string): Promise<ScreenshotResult> {
    if (this.busy) throw new Error(t("Wait for the current answer to finish."))
    this.supersedeProbe()
    this.setBusy(true)
    const restore = this.deps.hideForCapture?.()
    try {
      const shot = await this.deps.capture()
      restore?.()
      const { text, tokens } = await this.deps.llm.vision(shot.base64, prompt?.trim() || SCREENSHOT_PROMPT, this.systemPrompt())
      this.push({ role: "assistant", kind: "screenshot", text: text || t("(no description)") })
      return { text, tokens, dimensions: `${shot.width}x${shot.height}` }
    } catch (err) {
      restore?.()
      this.push({ role: "assistant", kind: "error", text: errorText(err) })
      throw err
    } finally {
      this.setBusy(false)
      this.drainSoon()
    }
  }

  /** Check queued utterances one at a time; pauses while a visible reply runs. */
  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      while (this.queued.length > 0 && !this.busy) {
        const items = this.queued
        this.queued = []
        const mode = this.deps.settings.get().autoAnswer
        if (mode === "off") break
        // What follows a question already answered gets an answer only when it asks something new.
        const followUp = items.every((i) => i.followUp)
        const first = items[0].from
        const sameVoice = items.every((i) => i.from.channel === first.channel && i.from.speaker === first.speaker)
        const from = sameVoice ? first : { channel: first.channel, speaker: null }
        await this.answerUtterance(items.map((i) => i.text).join(" "), mode === "questions" || followUp, followUp, from)
      }
    } finally {
      this.draining = false
    }
  }

  private drainSoon(): void {
    if (this.queued.length > 0) void this.drain()
  }

  /** A user action wins over an undecided auto-answer check: its result is discarded. */
  private supersedeProbe(): void {
    if (this.probe) this.probe.superseded = true
    this.probe = null
  }

  private async answerUtterance(text: string, mayDecline: boolean, followUp: boolean, from: HeardFrom): Promise<void> {
    const ask = followUp
      ? `Heard in the meeting, right after the question already answered above: "${text}"\n\nIf this asks the user something new or calls for a new reply from them, ${ANSWER_IT}. If it only goes on with, rephrases or repeats what was already answered, or calls for no reply, reply with exactly ${SKIP_TOKEN} and nothing else.`
      : mayDecline
        ? `Heard in the meeting: "${text}"\n\nIf this asks the user something or calls for a reply from them (a question, a request, a task, in any language), ${ANSWER_IT}. If it does not (small talk, a plain statement), reply with exactly ${SKIP_TOKEN} and nothing else.`
        : `Heard in the meeting: "${text}"\n\nThe user wants an answer to this: ${ANSWER_IT}.`
    const message = await this.reply(ask, "auto", { heard: text, from, gate: mayDecline })
    if (message) this.emit("auto-answer", message)
  }

  /**
   * One LLM turn. For an auto-answer, `heard` is pushed to the conversation only once the
   * reply commits to answering; with `gate`, the start of the stream is held back until it
   * is clear whether the model answered or returned SKIP_TOKEN, so a skip shows nothing at all.
   */
  private async reply(
    userContent: string,
    kind: "text" | "auto",
    opts: { heard?: string; from?: HeardFrom; gate?: boolean; early?: boolean; onCommit?: (heardId: string | null) => void } = {}
  ): Promise<ChatMessage | null> {
    // send() has already pushed the user's message; an auto-answer has not pushed anything yet.
    const history = opts.heard === undefined ? this.history.slice(0, -1) : this.history
    const messages = buildMessages({ system: this.systemPrompt(), history, transcript: this.deps.session.transcriptText() })
    messages.push({ role: "user", content: userContent })

    const id = newId()
    const probe = opts.gate ? { superseded: false, early: opts.early === true } : null
    if (probe) this.probe = probe
    let state: "wait" | "skip" | "answer" = probe ? "wait" : "answer"
    let committed = false
    let head = ""
    /** Become visible: show what was heard and mark chat busy. Refused if a user action took over. */
    const commit = (): boolean => {
      if (probe) {
        if (probe.superseded || this.busy) return false
        this.probe = null
      }
      const heard = opts.heard !== undefined ? this.push({ role: "user", kind: "auto", text: opts.heard, from: opts.from }) : null
      this.setBusy(true)
      committed = true
      opts.onCommit?.(heard?.id ?? null)
      return true
    }
    if (!probe) commit()
    try {
      const { text: reply } = await this.deps.llm.chat(messages, (delta) => {
        if (state === "skip") return
        if (state === "wait") {
          head += delta
          const decision = gateDecision(head)
          if (decision === "wait") return
          state = decision === "answer" && commit() ? "answer" : "skip"
          if (state === "answer") this.emit("chunk", { id, text: head })
          return
        }
        this.emit("chunk", { id, text: delta })
      }, probe ? "auto" : "answer")
      // `state` is changed inside the stream callback, which TypeScript's narrowing cannot see.
      const outcome = state as "wait" | "skip" | "answer"
      if (outcome !== "answer") {
        if (outcome === "skip" || gateDecision(reply ?? "") !== "answer" || !commit()) {
          if (!probe?.superseded) console.info(probe?.early ? "[auto-answer] question not finished yet:" : "[auto-answer] no answer needed:", (opts.heard ?? "").slice(0, 120))
          return null
        }
      }
      return this.push({ id, role: "assistant", kind, text: reply || t("(empty reply)") })
    } catch (err) {
      if (committed) this.push({ id, role: "assistant", kind: "error", text: errorText(err) })
      else console.warn("[auto-answer] failed:", errorText(err))
      return null
    } finally {
      if (probe && this.probe === probe) this.probe = null
      if (committed) this.setBusy(false)
    }
  }

  /**
   * Whether an utterance only follows a question already answered: it repeats its start (`covered`), or
   * another voice speaks after it (someone answering, or adding to it) before its own speaker talks again.
   */
  private followsAnswered(key: string, speaker: number | null, covered: boolean): boolean {
    if (speaker === null) return covered
    if (covered) {
      this.askedBy.set(key, speaker)
      return true
    }
    const asker = this.askedBy.get(key)
    if (asker === undefined) return false
    if (asker !== speaker) return true
    this.askedBy.delete(key)
    return false
  }

  /**
   * `text`, an utterance of channel `key`, minus what early answers already covered: the start of the same
   * utterance, or the same words picked up by the other channel (speakers heard by the microphone).
   * With `consume`, the utterance is complete, and this channel's records then only match as such echoes.
   */
  private unanswered(text: string, key: string, consume: boolean): { rest: string; covered: boolean; record: AnsweredRecord | null } {
    const now = Date.now()
    this.answered = this.answered.filter((a) => now - a.at < ANSWERED_TTL_MS)
    let rest = text
    let record: AnsweredRecord | null = null
    for (const a of this.answered) {
      const after = remainderAfter(text, a.text, a.channel === key && !a.consumed)
      if (after !== null && after.length < rest.length) {
        rest = after
        record = a
      }
    }
    if (consume) for (const a of this.answered) if (a.channel === key) a.consumed = true
    return { rest, covered: record !== null, record }
  }

  /** Fills in who asked a question shown before its voice was known (an early answer's). */
  private nameAsker(id: string, utterance: Utterance): void {
    const message = this.history.find((m) => m.id === id)
    if (!message || (message.from && message.from.speaker !== null)) return
    message.from = fromOf(utterance)
    this.emit("updated", { ...message })
  }

  private systemPrompt(): string {
    return composeSystemPrompt(this.deps.settings.activePrompt(), this.deps.settings.get(), this.deps.llm.languageInstruction())
  }

  private push(partial: Omit<ChatMessage, "id" | "timestamp"> & { id?: string }): ChatMessage {
    const message: ChatMessage = { id: partial.id ?? newId(), timestamp: Date.now(), ...partial }
    this.history.push(message)
    if (this.history.length > MAX_HISTORY) this.history = this.history.slice(-MAX_HISTORY)
    this.emit("message", message)
    return message
  }

  private setBusy(value: boolean): void {
    this.busy = value
    this.emit("busy", value)
  }
}

export interface PromptParts {
  system: string
  history: ChatMessage[]
  transcript: string
}

/** The active prompt plus the user's background notes, the answer layout and length, and the language. */
export function composeSystemPrompt(prompt: Prompt, settings: Pick<Settings, "answerLength">, languageInstruction: string): string {
  const parts = [prompt.content.trim()]
  const notes = prompt.notes?.trim()
  if (notes) parts.push(`Background about the user, use it whenever relevant:\n${notes}`)
  parts.push(ANSWER_FORMAT)
  parts.push(ANSWER_LENGTHS[settings.answerLength]?.instruction ?? ANSWER_LENGTHS.auto.instruction)
  parts.push(languageInstruction)
  return parts.join("\n\n")
}

/** Assemble the LLM message list: system prompt, live-meeting context, recent history. */
export function buildMessages(parts: PromptParts): LlmMessage[] {
  const messages: LlmMessage[] = [{ role: "system", content: parts.system }]

  const transcript = parts.transcript.trim()
  if (transcript) {
    messages.push({
      role: "system",
      content:
        "Live transcript of the meeting the user is in right now (most recent last). Use it as context when relevant:\n" +
        transcript.slice(-TRANSCRIPT_IN_PROMPT)
    })
  }

  for (const m of parts.history.slice(-HISTORY_IN_PROMPT)) {
    if (m.kind === "error") continue
    let content = m.text
    if (m.kind === "screenshot") content = `[Screenshot analysis]\n${m.text}`
    if (m.kind === "auto" && m.role === "user") {
      const who = m.from ? segmentLabel(m.from) : ""
      content = `[Heard in the meeting${who ? `, from ${who}` : ""}] ${m.text}`
    }
    messages.push({ role: m.role, content })
  }
  return messages
}

/**
 * What the model replies, alone, when what it heard needs no answer. The model decides in
 * any language; word lists of question openers were English-only and missed most questions.
 */
export const SKIP_TOKEN = "[no-answer]"

/**
 * Gate on the start of a streamed reply: still undecided, the skip marker, or a real answer.
 * Answers open with a bold sentence, so leading markdown is ignored: "**[no-answer]**" is a skip too.
 */
export function gateDecision(soFar: string): "wait" | "skip" | "answer" {
  const t = soFar.replace(/^[\s*_`]+/, "")
  if (!t) return "wait"
  if (t.startsWith(SKIP_TOKEN)) return "skip"
  if (SKIP_TOKEN.startsWith(t)) return "wait"
  return "answer"
}

/**
 * What `full` says after `answered`, an earlier transcript of its start; null when `full` does not start with
 * it. The live text and the final one can differ by a word or two, so the last words of `answered` are looked
 * for near where they should be. For the same speech stream (`sameStream`), the word count is the fallback.
 */
export function remainderAfter(full: string, answered: string, sameStream: boolean): string | null {
  const f = tokens(full)
  const a = wordsOf(answered)
  if (a.length === 0 || f.length === 0) return null
  const anchor = a.slice(-3)
  let cut = -1
  for (let end = anchor.length; end <= f.length; end++) {
    const match = anchor.every((w, j) => f[end - anchor.length + j].word === w)
    if (match && (cut < 0 || Math.abs(end - a.length) < Math.abs(cut - a.length))) cut = end
  }
  if (cut < 0) {
    if (!sameStream) return null
    cut = Math.min(a.length, f.length)
  }
  // The words up to the cut must be the answered ones, give or take the few the transcription revised.
  const known = new Set(a)
  const before = f.slice(0, cut)
  if (before.filter((t) => known.has(t.word)).length < 0.6 * before.length) return null
  return full.slice(f[cut - 1].end).replace(/^[\s,.;:!?…-]+/u, "").trim()
}

/**
 * Words that may open or carry a question or a request: whether a pause is worth asking the model about.
 * Only a cheap filter (French and English, and "?" in any language): the model still decides, and every
 * utterance still gets the usual check once it ends.
 */
const QUESTION_MARKERS = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:` +
    [
      // French
      "quoi", "qu'est[- ]ce", "(?<!c')est[- ]ce", "quel(?:le)?s?", "lequel", "laquelle", "lesquel(?:le)?s",
      "comment", "pourquoi", "combien", "où", "quand",
      "(?:peux|pourrais|pouvez|pourriez|sais|savez|connais|connaissez|as|avez|penses|pensez|ferais|feriez|vois|voyez)[- ](?:tu|vous)",
      "(?:tu|vous) (?:peux|pourrais|pouvez|pourriez|sais|savez|connais|connaissez|penses|pensez|ferais|feriez|préfères|préférez)",
      "(?:parle|parlez|explique|expliquez|décris|décrivez|raconte|racontez|présente|présentez|donne|donnez|montre|montrez)",
      "(?:dis|dites)[- ](?:moi|nous)",
      "selon (?:toi|vous)", "à (?:ton|votre) avis",
      // English
      "what", "how", "why", "when", "where", "which", "who",
      "(?:can|could|would|will|do|did|have|are|were) you", "tell me", "explain", "describe", "walk me through"
    ].join("|") +
    String.raw`)(?![\p{L}\p{N}])`,
  "iu"
)

export function mayBeQuestion(text: string): boolean {
  const t = text.replace(/[’‘]/g, "'")
  return t.includes("?") || QUESTION_MARKERS.test(t)
}

function tokens(text: string): { word: string; end: number }[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ word: m[0].toLowerCase(), end: (m.index ?? 0) + m[0].length }))
}

function wordsOf(text: string): string[] {
  return tokens(text).map((t) => t.word)
}

function fromOf(utterance: Utterance): HeardFrom {
  return { channel: utterance.channel ?? null, speaker: utterance.speaker }
}

function letterCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length
}

function errorText(err: unknown): string {
  return describeError(err)
}

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

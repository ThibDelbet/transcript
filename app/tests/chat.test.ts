import { describe, expect, it } from "vitest"
import { buildMessages, composeSystemPrompt, gateDecision, mayBeQuestion, remainderAfter, SKIP_TOKEN } from "../electron/services/chat"
import { formatTranscript } from "../electron/services/session"
import { ANSWER_FORMAT, ANSWER_LENGTHS, DEFAULT_PROMPT, type ChatMessage } from "../shared/types"

const msg = (role: ChatMessage["role"], text: string, kind: ChatMessage["kind"] = "text"): ChatMessage => ({
  id: text,
  role,
  kind,
  text,
  timestamp: 0
})

describe("buildMessages", () => {
  it("puts the system prompt first, then transcript, then history", () => {
    const out = buildMessages({
      system: "SYS",
      transcript: "we talked about kafka",
      history: [msg("user", "hi"), msg("assistant", "hello")]
    })
    expect(out[0]).toEqual({ role: "system", content: "SYS" })
    expect(out[1].role).toBe("system")
    expect(out[1].content).toContain("we talked about kafka")
    expect(out.slice(2)).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" }
    ])
  })

  it("skips the transcript block when empty, drops errors, labels screenshots and heard turns", () => {
    const out = buildMessages({
      system: "SYS",
      transcript: "   ",
      history: [msg("assistant", "boom", "error"), msg("assistant", "seen", "screenshot"), msg("user", "what is kafka", "auto")]
    })
    expect(out).toHaveLength(3)
    expect(out[1].content).toBe("[Screenshot analysis]\nseen")
    expect(out[2].content).toBe("[Heard in the meeting] what is kafka")
  })

  it("tells the model who asked what was heard", () => {
    const heard = { ...msg("user", "c'est quoi Kafka", "auto"), from: { channel: "them" as const, speaker: 1 } }
    const out = buildMessages({ system: "SYS", transcript: "", history: [heard] })
    expect(out[1].content).toBe("[Heard in the meeting, from Speaker 2] c'est quoi Kafka")
  })

  it("keeps only the most recent history and the tail of a long transcript", () => {
    const history = Array.from({ length: 30 }, (_, i) => msg(i % 2 ? "assistant" : "user", `m${i}`))
    const out = buildMessages({ system: "S", transcript: "x".repeat(10000), history })
    expect(out.filter((m) => m.role !== "system")).toHaveLength(12)
    expect(out.at(-1)?.content).toBe("m29")
    expect(out[1].content.length).toBeLessThan(4200)
  })
})

describe("composeSystemPrompt", () => {
  it("adds background notes, the spoken layout, the length rule and the language", () => {
    const out = composeSystemPrompt({ ...DEFAULT_PROMPT, notes: "I am a data engineer at Acme." }, { answerLength: "short" }, "Respond in English.")
    expect(out.startsWith(DEFAULT_PROMPT.content)).toBe(true)
    expect(out).toContain("Background about the user")
    expect(out).toContain("I am a data engineer at Acme.")
    expect(out).toContain(ANSWER_FORMAT)
    expect(out).toContain(ANSWER_LENGTHS.short.instruction)
    expect(out.endsWith("Respond in English.")).toBe(true)
  })

  it("omits the background block when notes are empty", () => {
    const out = composeSystemPrompt({ ...DEFAULT_PROMPT, notes: "" }, { answerLength: "auto" }, "L")
    expect(out).not.toContain("Background about the user")
  })
})

describe("gateDecision", () => {
  it("waits while the reply could still be the skip marker", () => {
    expect(gateDecision("")).toBe("wait")
    expect(gateDecision("  ")).toBe("wait")
    expect(gateDecision("[")).toBe("wait")
    expect(gateDecision("[no-ans")).toBe("wait")
  })
  it("skips on the marker, answers on anything else", () => {
    expect(gateDecision(SKIP_TOKEN)).toBe("skip")
    expect(gateDecision(` ${SKIP_TOKEN}
`)).toBe("skip")
    expect(gateDecision("Kafka is a distributed log")).toBe("answer")
    expect(gateDecision("Kafka — это распределённый лог")).toBe("answer")
    expect(gateDecision("[1] first point")).toBe("answer")
  })
  it("sees through markdown around the marker, since answers open in bold", () => {
    expect(gateDecision("**")).toBe("wait")
    expect(gateDecision("**[no-")).toBe("wait")
    expect(gateDecision(`**${SKIP_TOKEN}**`)).toBe("skip")
    expect(gateDecision(`_${SKIP_TOKEN}_`)).toBe("skip")
    expect(gateDecision("**Kafka is a distributed log.**")).toBe("answer")
  })
})

describe("formatTranscript", () => {
  const seg = (text: string, speaker: number | null) => ({ text, timestamp: 0, confidence: 1, speaker })
  it("joins plain segments with spaces when there is no diarization", () => {
    expect(formatTranscript([seg("hello", null), seg("world", null)])).toBe("hello world")
  })
  it("labels speaker changes and merges consecutive turns", () => {
    const out = formatTranscript([seg("hi", 0), seg("there", 0), seg("hello", 1), seg("back", 0)])
    expect(out).toBe("Speaker 1: hi there\nSpeaker 2: hello\nSpeaker 1: back")
  })
})

describe("ChatService priorities", () => {
  it("a screen analysis is not blocked by an auto-answer check still deciding", async () => {
    const { ChatService, SKIP_TOKEN } = await import("../electron/services/chat")
    const { DEFAULT_PROMPT } = await import("../shared/types")
    let finishCheck: (() => void) | null = null
    const llm = {
      // The auto-answer check streams nothing for a while, then declines.
      chat: (_m: unknown, onChunk?: (d: string) => void) =>
        new Promise<{ text: string }>((resolve) => {
          finishCheck = () => {
            onChunk?.(SKIP_TOKEN)
            resolve({ text: SKIP_TOKEN })
          }
        }),
      vision: async () => ({ text: "A code editor with a failing test.", tokens: 10 }),
      languageInstruction: () => ""
    }
    const chat = new ChatService({
      settings: { get: () => ({ autoAnswer: "questions", answerLength: "auto" }), activePrompt: () => DEFAULT_PROMPT } as never,
      llm: llm as never,
      session: { transcriptText: () => "", getLastUtterance: () => null } as never,
      capture: async () => ({ base64: "x", width: 10, height: 10 }) as never
    })
    const check = chat.autoAnswer({ text: "We moved the standup to Thursday.", speaker: null, channel: "them", timestamp: Date.now() })
    const shot = await chat.screenshot()
    expect(shot.text).toContain("code editor")
    finishCheck!()
    await check
    const kinds = chat.getHistory().map((m) => m.kind)
    expect(kinds).toEqual(["screenshot"])
  })

  it("answers the user's own microphone in always mode only", async () => {
    const { ChatService } = await import("../electron/services/chat")
    let calls = 0
    let mode = "questions"
    const chat = new ChatService({
      settings: { get: () => ({ autoAnswer: mode, answerLength: "auto" }), activePrompt: () => DEFAULT_PROMPT } as never,
      llm: { chat: async () => { calls++; return { text: "x" } }, languageInstruction: () => "" } as never,
      session: { transcriptText: () => "" } as never,
      capture: async () => ({}) as never
    })
    const mine = { text: "C'est quoi un stateful sur Flutter ?", speaker: null, channel: "you" as const, timestamp: Date.now() }
    await chat.autoAnswer(mine)
    expect(calls).toBe(0)
    mode = "always"
    await chat.autoAnswer(mine)
    expect(calls).toBe(1)
  })
})

describe("remainderAfter", () => {
  const asked = "Sur le métier PHP, c'est quoi selon toi les qualités d'un bon développeur"
  it("keeps what came after the part already answered", () => {
    const full = "Sur le métier PHP, c'est quoi selon toi les qualités d'un bon développeur, un ingénieur PHP. Alors déjà, c'est ce que je dis souvent."
    expect(remainderAfter(full, asked, true)).toBe("un ingénieur PHP. Alors déjà, c'est ce que je dis souvent.")
    expect(remainderAfter(asked, asked, true)).toBe("")
  })
  it("survives a word the transcription revised in the final text", () => {
    const full = "Sur le métier PHP, c'est quoi d'après toi les qualités d'un bon développeur ? Et en équipe ?"
    expect(remainderAfter(full, asked, true)).toBe("Et en équipe ?")
  })
  it("matches the other channel only when it heard the same words", () => {
    const echo = "le métier PHP c'est quoi selon toi les qualités d'un bon développeur un ingénieur"
    expect(remainderAfter(echo, asked, false)).toBe("un ingénieur")
    expect(remainderAfter("Je pense que c'est surtout la rigueur et les tests.", asked, false)).toBeNull()
  })
  it("falls back on the word count within the same stream only", () => {
    // The final text gained a word and lost the last ones: the cut lands after as many words as were answered.
    const revised = "Sur le métier PHP c'est quoi selon toi les vraies qualités d'un dev confirmé ensuite"
    expect(remainderAfter(revised, asked, false)).toBeNull()
    expect(remainderAfter(revised, asked, true)).toBe("confirmé ensuite")
  })
})

describe("mayBeQuestion", () => {
  it("spots questions and requests in French and English", () => {
    for (const q of [
      "c'est quoi selon toi les qualités d'un bon développeur",
      "Est-ce que tu as déjà utilisé Riverpod",
      "est ce que vous avez des questions",
      "Explique-moi comment fonctionne Symfony",
      "dis-moi ce que c'est un stateful",
      "Peux-tu me parler de ton dernier projet",
      "So how would you scale this",
      "Tell me about yourself",
      "Und warum?"
    ]) expect(mayBeQuestion(q), q).toBe(true)
  })
  it("lets plain statements through without asking the model", () => {
    for (const s of ["Alors déjà, c'est ce que je dis souvent dans mes entretiens", "C'est ce qu'on a fait", "On a migré le backend en Symfony 7", "We shipped it last week"]) {
      expect(mayBeQuestion(s), s).toBe(false)
    }
  })
})

describe("ChatService early answers", () => {
  async function setupChat(mode: "questions" | "always" = "always") {
    const { ChatService } = await import("../electron/services/chat")
    const asks: string[] = []
    const chat = new ChatService({
      settings: { get: () => ({ autoAnswer: mode, answerLength: "short" }), activePrompt: () => DEFAULT_PROMPT } as never,
      llm: {
        chat: async (messages: { content: string }[], onChunk?: (d: string) => void) => {
          const ask = messages[messages.length - 1].content
          asks.push(ask)
          // A finished question is answered; an unfinished one, or what only follows it, is not.
          const text = /bon développeur"/.test(ask) || /Tell me about yourself/.test(ask) ? "**La rigueur, les tests et la sécurité.**" : SKIP_TOKEN
          onChunk?.(text)
          return { text, tokens: 1 }
        },
        languageInstruction: () => ""
      } as never,
      session: { transcriptText: () => "", getLastUtterance: () => null } as never,
      capture: async () => ({}) as never
    })
    return { chat, asks }
  }
  const them = (text: string) => ({ text, speaker: null, channel: "them" as const, timestamp: Date.now() })
  const asked = "Sur le métier PHP, c'est quoi selon toi les qualités d'un bon développeur"
  const full = `${asked}, un ingénieur en développement PHP. Alors déjà, c'est ce que je dis souvent dans mes entretiens.`

  it("answers a finished question at a pause, then only checks what followed it", async () => {
    const { chat, asks } = await setupChat("always")
    await chat.earlyAnswer(them("Sur le métier PHP, c'est quoi selon toi"))
    expect(chat.getHistory()).toHaveLength(0)
    await chat.earlyAnswer(them(asked))
    expect(chat.getHistory().map((m) => `${m.role}/${m.kind}: ${m.text}`)).toEqual([
      `user/auto: ${asked}`,
      "assistant/auto: **La rigueur, les tests et la sécurité.**"
    ])
    // The utterance ends much later: only what came after the question is left, and it asks nothing new.
    await chat.autoAnswer(them(full))
    expect(asks.at(-1)).toContain('right after the question already answered above: "un ingénieur en développement PHP. Alors déjà')
    expect(chat.getHistory()).toHaveLength(2)
  })

  it("leaves the utterance whole when the question was not finished at any pause", async () => {
    const { chat, asks } = await setupChat("always")
    await chat.earlyAnswer(them("Sur le métier PHP, c'est quoi selon toi"))
    await chat.autoAnswer(them("Sur le métier PHP, c'est quoi selon toi la qualité numéro un ?"))
    expect(asks.at(-1)).toContain('Heard in the meeting: "Sur le métier PHP, c\'est quoi selon toi la qualité numéro un ?"')
    expect(asks.at(-1)).toContain("The user wants an answer to this")
  })

  it("asks the model nothing for a statement or for words already checked", async () => {
    const { chat, asks } = await setupChat("always")
    await chat.earlyAnswer(them("On a migré tout le backend en Symfony 7"))
    expect(asks).toHaveLength(0)
    await chat.earlyAnswer(them("Sur le métier PHP, c'est quoi selon toi"))
    await chat.earlyAnswer(them("Sur le métier PHP, c'est quoi selon toi."))
    expect(asks).toHaveLength(1)
  })

  it("does not answer again the same question heard through the microphone", async () => {
    const { chat, asks } = await setupChat("always")
    await chat.earlyAnswer(them(asked))
    await chat.autoAnswer({ text: `${asked} un ingénieur`, speaker: null, channel: "you", timestamp: Date.now() })
    expect(asks.at(-1)).toContain('right after the question already answered above: "un ingénieur"')
    expect(chat.getHistory()).toHaveLength(2)
  })

  it("never answers the microphone hearing the speakers", async () => {
    const { chat, asks } = await setupChat("always")
    const echo = { text: `${asked}, un ingénieur`, speaker: null, channel: "you" as const, timestamp: Date.now(), echo: true }
    await chat.earlyAnswer(echo)
    await chat.autoAnswer(echo)
    expect(asks).toHaveLength(0)
    expect(chat.getHistory()).toHaveLength(0)
  })

  it("looks only for a new question at a pause after the part already answered", async () => {
    const { chat, asks } = await setupChat("always")
    await chat.earlyAnswer(them(asked))
    await chat.earlyAnswer(them(`${asked}, un ingénieur en développement PHP ? Alors déjà, c'est quoi`))
    expect(asks.at(-1)).toContain('right after the question already answered above, the speaker may still be talking: "un ingénieur en développement PHP ?')
    expect(asks.at(-1)).toContain("new, complete question")
    expect(chat.getHistory()).toHaveLength(2)
  })

  it("treats what another voice says after an answered question as following it, until the asker speaks again", async () => {
    const { chat, asks } = await setupChat("always")
    await chat.earlyAnswer(them(asked))
    await chat.autoAnswer({ ...them(asked), speaker: 0 })
    await chat.autoAnswer({ ...them("Alors déjà, c'est ce que je dis souvent dans mes entretiens."), speaker: 1 })
    expect(asks.at(-1)).toContain('right after the question already answered above: "Alors déjà')
    expect(chat.getHistory()).toHaveLength(2)
    await chat.autoAnswer({ ...them("D'accord, et concrètement, comment tu testes une API Symfony ?"), speaker: 0 })
    expect(asks.at(-1)).toContain("The user wants an answer to this")
  })

  it("shows who asked: the voice of an answered question, filled in later for an early answer", async () => {
    const { chat } = await setupChat("always")
    const updated: { id: string; speaker: number | null }[] = []
    chat.on("updated", (m: { id: string; from?: { speaker: number | null } }) => updated.push({ id: m.id, speaker: m.from?.speaker ?? null }))
    await chat.earlyAnswer(them(asked))
    const heard = chat.getHistory()[0]
    expect(heard.from).toEqual({ channel: "them", speaker: null })
    await chat.autoAnswer({ ...them(asked), speaker: 1 })
    expect(updated).toEqual([{ id: heard.id, speaker: 1 }])
    expect(chat.getHistory()[0].from).toEqual({ channel: "them", speaker: 1 })
    await chat.autoAnswer({ ...them("Tell me about yourself"), speaker: 0 })
    expect(chat.getHistory().at(-2)?.from).toEqual({ channel: "them", speaker: 0 })
  })

  it("ignores the user's own microphone in questions mode", async () => {
    const { chat, asks } = await setupChat("questions")
    await chat.earlyAnswer({ text: "Tell me about yourself", speaker: null, channel: "you", timestamp: Date.now() })
    expect(asks).toHaveLength(0)
    await chat.earlyAnswer(them("Tell me about yourself"))
    expect(asks).toHaveLength(1)
  })
})

import { describe, expect, it } from "vitest"
import { afterLetters, cutText, SpeakerSplitter, wordsOf, type Token, type VoiceSegment } from "../electron/services/speakers"

const RATE = 16000

/** Audio where a voice is a constant level: the stand-in model below tells voices apart by it; 0 is silence. */
function voice(level: number, seconds: number): Float32Array {
  return new Float32Array(Math.round(seconds * RATE)).fill(level)
}

/** A stand-in for the diarization model: one voice per level, numbered from 1 by first appearance, like the model. */
function fakeDiarize(pcm: Float32Array): VoiceSegment[] {
  const out: VoiceSegment[] = []
  const ids = new Map<number, number>()
  let start = 0
  for (let i = 1; i <= pcm.length; i++) {
    if (i < pcm.length && pcm[i] === pcm[start]) continue
    const level = pcm[start]
    if (level !== 0) {
      if (!ids.has(level)) ids.set(level, ids.size + 1)
      out.push({ t0: (start / RATE) * 1000, t1: (i / RATE) * 1000, speaker: ids.get(level)! })
    }
    start = i
  }
  return out
}

/** The speech model's tokens for words said from `t0` ms, one word every 300 ms. */
function said(text: string, t0: number): Token[] {
  return text.split(" ").map((w, i) => ({ text: ` ${w}`, t0: t0 + i * 300 }))
}

const QUESTION = "c'est quoi selon toi les qualités d'un bon développeur"
const ANSWER = "alors déjà je dis souvent que la rigueur passe avant tout"

describe("wordsOf", () => {
  it("joins the pieces of a word and times it by its first letters", () => {
    const tokens = [
      { text: " ", t0: 5000 },
      { text: "qua", t0: 5120 },
      { text: "li", t0: 5200 },
      { text: "tés", t0: 5280 },
      { text: ",", t0: 5300 },
      { text: " P", t0: 9040 },
      { text: "H", t0: 9120 },
      { text: "P", t0: 9440 },
      { text: "<fr-FR>", t0: 9500 }
    ]
    expect(wordsOf(tokens)).toEqual([
      { text: " qualités,", t0: 5120 },
      { text: " PHP<fr-FR>", t0: 9040 }
    ])
  })
})

describe("cutText", () => {
  it("cuts the speech model's own text where each speaker starts, keeping its spacing", () => {
    const text = "Les qualités d'un bon développeur PHP ? Alors déjà, c'est la rigueur."
    const runs = [wordsOf(said("Les qualités d'un bon développeur P HP ?", 0)), wordsOf(said("Alors déjà, c'est la rigueur.", 3000))]
    expect(cutText(text, runs)).toEqual(["Les qualités d'un bon développeur PHP ?", "Alors déjà, c'est la rigueur."])
  })
  it("gives up when the text and the words do not hold the same letters", () => {
    expect(cutText("Something else entirely, much longer than the words", [wordsOf(said("one two", 0)), wordsOf(said("three", 900))])).toBeNull()
  })
})

describe("afterLetters", () => {
  it("leaves out the letters already posted, from the word that follows", () => {
    expect(afterLetters("Bonjour à tous. Alors déjà, on commence ?", "Bonjouràtous".length)).toBe("Alors déjà, on commence ?")
    expect(afterLetters("Bonjour", 0)).toBe("Bonjour")
    expect(afterLetters("Bonjour", 7)).toBe("")
  })
})

describe("SpeakerSplitter", () => {
  it("splits an utterance where the voice changes, at the right word", () => {
    const splitter = new SpeakerSplitter(fakeDiarize)
    splitter.feed(voice(0.1, 3.5))
    splitter.feed(voice(0.2, 4))
    const tokens = [...said(QUESTION, 200), ...said(ANSWER, 3800)]
    expect(splitter.split(`${QUESTION} ${ANSWER}`, tokens)).toEqual([
      { speaker: 0, text: QUESTION },
      { speaker: 1, text: ANSWER }
    ])
  })

  it("keeps each voice's number across utterances, with no gap", () => {
    const splitter = new SpeakerSplitter(fakeDiarize)
    const utterance = (level: number, text: string) => {
      splitter.feed(voice(0, 0.3))
      splitter.feed(voice(level, 3))
      splitter.feed(voice(0, 0.5))
      return splitter.split(text, said(text, 400)).map((t) => t.speaker)
    }
    expect(utterance(0.1, "bonjour à tous merci d'être là aujourd'hui")).toEqual([0])
    expect(utterance(0.2, "merci à vous je suis ravie d'être ici")).toEqual([1])
    expect(utterance(0.3, "et moi je prendrai la suite sur la technique")).toEqual([2])
    expect(utterance(0.1, "parfait alors commençons par ton parcours")).toEqual([0])
  })

  it("does not split for a blip of another voice under one word", () => {
    const splitter = new SpeakerSplitter(fakeDiarize)
    splitter.feed(voice(0.1, 2))
    splitter.feed(voice(0.2, 0.2))
    splitter.feed(voice(0.1, 2))
    const text = "on travaille en Symfony et en Flutter depuis deux ans maintenant"
    expect(splitter.split(text, said(text, 100))).toEqual([{ speaker: 0, text }])
  })

  it("posts the turn before another voice once that voice has gone on, then the rest at the end", () => {
    const splitter = new SpeakerSplitter(fakeDiarize)
    splitter.feed(voice(0.1, 3.5))
    splitter.feed(voice(0.2, 1))
    const early = [...said(QUESTION, 200), ...said("alors déjà", 3800)]
    // Two words of the new voice are not enough to call it a new turn.
    expect(splitter.takeOver(`${QUESTION} alors déjà`, early, 0)).toBeNull()
    splitter.feed(voice(0.2, 3))
    const tokens = [...said(QUESTION, 200), ...said(ANSWER, 3800)]
    const done = splitter.takeOver(`${QUESTION} ${ANSWER}`, tokens, 0)
    expect(done).toEqual({ turns: [{ speaker: 0, text: QUESTION }], words: QUESTION.split(" ").length })
    // The end of the utterance only brings what was not posted.
    expect(splitter.split(ANSWER, tokens, done!.words)).toEqual([{ speaker: 1, text: ANSWER }])
  })
})

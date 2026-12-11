/**
 * Splits the system audio into its speakers. Two people who talk without a pause come out of the speech
 * model as one utterance; a diarization model (who spoke when) runs on that utterance's audio, each word
 * goes to the voice speaking at its time, and every change of voice starts a new turn. Speaker numbers
 * hold for the whole session: a short sample of each voice already heard is put before the audio, so the
 * model finds those voices again, however long ago they spoke.
 *
 * Pure logic: the diarization model is passed in (the speech worker calls the native library).
 */

const SAMPLE_RATE = 16000
/** Each known voice is recalled with this much of its speech. */
const VOICE_SAMPLE_MS = 5000
/** A stretch of one voice shorter than this is not kept as its sample. */
const MIN_VOICE_SAMPLE_MS = 1200
/** Trimmed from both ends of a sample, where the voices may still overlap. */
const VOICE_SAMPLE_MARGIN_MS = 150
/** The model tells at most four voices apart: three are recalled, leaving room for a new one. */
const MAX_RECALLED_VOICES = 3
/** A detected voice is a known one when it covers this much of that voice's sample. */
const MIN_MATCH_MS = 600
/** A word this close to a stretch of voice belongs to it (word times and voice edges are both approximate). */
const WORD_TOLERANCE_MS = 250
/** A word in a gap between voices goes to the nearest one within this distance. */
const NEAREST_VOICE_MS = 1500
/** A turn shorter than this, with fewer words than MIN_TURN_WORDS, is a blip of the model, not a new speaker. */
const MIN_TURN_MS = 700
const MIN_TURN_WORDS = 3
/** While an utterance goes on, another voice that has spoken this long has taken over: the turn before it is over. */
const TAKEOVER_MS = 1200
/** Stands for "the voice heard last" before any voice was told apart; numbered like a new voice when used. */
const UNKNOWN_VOICE = -1000

/** A speech-model token, timed in ms from the start of the speech stream. */
export interface Token {
  text: string
  t0: number
}

/** A stretch of one voice, in ms within the audio given to the model; `speaker` is the model's own id. */
export interface VoiceSegment {
  t0: number
  t1: number
  speaker: number
}

/** Who spoke when in 16 kHz mono audio. */
export type Diarize = (pcm: Float32Array) => VoiceSegment[]

/** Part of an utterance said by one speaker; `speaker` counts from 0 and holds for the session. */
export interface Turn {
  speaker: number
  text: string
}

export interface Word {
  text: string
  t0: number
}

interface Run {
  speaker: number
  words: Word[]
}

export class SpeakerSplitter {
  /** Audio of the current speech stream: what the speech model was fed since the stream began. */
  private chunks: Float32Array[] = []
  private samples = 0
  /** A sample of every voice heard so far, the most recent first. */
  private voices: { speaker: number; pcm: Float32Array }[] = []
  private nextSpeaker = 0
  /**
   * The voices found in the stream, kept while no audio comes in (a check, then the split of the same audio).
   * A voice not recalled has a provisional negative id until one of its turns is posted (see named).
   */
  private found: { samples: number; spoken: VoiceSegment[] } | null = null
  /** Session numbers given to the stream's new voices, by provisional id: given only to a voice whose turn is posted. */
  private named = new Map<number, number>()

  constructor(private readonly diarize: Diarize) {}

  feed(pcm: Float32Array): void {
    this.chunks.push(pcm)
    this.samples += pcm.length
  }

  /** The stream is over: its audio is dropped. */
  discard(): void {
    this.chunks = []
    this.samples = 0
    this.found = null
    this.named.clear()
  }

  /**
   * While the utterance goes on: the turns another voice has finished by taking over (it has spoken for
   * TAKEOVER_MS), and how many words they hold; null when no one took over. `text` is the part of the
   * stream's text not posted yet, and the stream's words after `skipWords` are its words.
   */
  takeOver(text: string, tokens: Token[], skipWords: number): { turns: Turn[]; words: number } | null {
    const words = wordsOf(tokens).slice(skipWords)
    if (words.length < 2 * MIN_TURN_WORDS || this.samples === 0) return null
    const runs = smooth(attribute(words, this.voicesInStream(), this.voices[0]?.speaker ?? UNKNOWN_VOICE))
    const last = runs[runs.length - 1]
    if (runs.length < 2 || last.words.length < MIN_TURN_WORDS || last.words[last.words.length - 1].t0 - last.words[0].t0 < TAKEOVER_MS) return null
    // The live text and its words disagree (a revision under way): the end of the utterance will split it.
    const parts = cutText(text, runs.map((r) => r.words))
    if (!parts) return null
    const done = runs.slice(0, -1)
    return { turns: done.map((r, i) => ({ speaker: this.number(r.speaker), text: parts[i] })), words: done.reduce((n, r) => n + r.words.length, 0) }
  }

  /**
   * The utterance just finished: its text as turns, one per change of speaker. `text` is the part of the
   * stream's text not posted yet, and the stream's tokens after `skipWords` words are its tokens, timed from
   * the start of the stream. The next stream starts empty.
   */
  split(text: string, tokens: Token[], skipWords = 0): Turn[] {
    const words = wordsOf(tokens).slice(skipWords)
    if (words.length === 0 || this.samples === 0) {
      const speaker = this.number(this.voices[0]?.speaker ?? UNKNOWN_VOICE)
      this.discard()
      return [{ speaker, text }]
    }
    const spoken = this.voicesInStream()
    const runs = smooth(attribute(words, spoken, this.voices[0]?.speaker ?? UNKNOWN_VOICE)).map((r) => ({ ...r, speaker: this.number(r.speaker) }))
    // Only voices that got a number (they said something kept) are remembered.
    this.remember(spoken.flatMap((v) => (v.speaker >= 0 ? [v] : this.named.has(v.speaker) ? [{ ...v, speaker: this.named.get(v.speaker)! }] : [])), concat(this.chunks))
    this.discard()
    if (runs.length === 1) return [{ speaker: runs[0].speaker, text }]
    // The speech model's own text is cut, to keep its spacing; the words' text is the fallback.
    const parts = cutText(text, runs.map((r) => r.words))
    return runs.map((r, i) => ({ speaker: r.speaker, text: parts?.[i] ?? clean(r.words.map((w) => w.text).join("")) }))
  }

  /** Who speaks when in the stream: recalled voices by their number, new ones by a provisional negative id. */
  private voicesInStream(): VoiceSegment[] {
    if (this.found?.samples === this.samples) return this.found.spoken
    // Known voices first, then the stream: the model numbers voices by first appearance.
    const recalled = this.voices.slice(0, MAX_RECALLED_VOICES)
    const offset = recalled.reduce((ms, v) => ms + durationMs(v.pcm), 0)
    const segments = this.diarize(concat([...recalled.map((v) => v.pcm), concat(this.chunks)]))
    const ids = matchVoices(segments, recalled, offset)
    const spoken: VoiceSegment[] = []
    for (const s of segments) {
      const speaker = ids.get(s.speaker)
      if (s.t1 > offset && speaker !== undefined) spoken.push({ t0: Math.max(0, s.t0 - offset), t1: s.t1 - offset, speaker })
    }
    this.found = { samples: this.samples, spoken }
    return spoken
  }

  /** The session number of a voice: recalled voices have theirs; a new one gets the next free number, once. */
  private number(id: number): number {
    if (id >= 0) return id
    let named = this.named.get(id)
    if (named === undefined) {
      named = this.nextSpeaker++
      this.named.set(id, named)
    }
    return named
  }

  /** Keeps the longest clear stretch of each voice of the utterance as its sample. */
  private remember(spoken: VoiceSegment[], audio: Float32Array): void {
    const best = new Map<number, VoiceSegment>()
    for (const s of spoken) {
      const current = best.get(s.speaker)
      if (!current || s.t1 - s.t0 > current.t1 - current.t0) best.set(s.speaker, s)
    }
    for (const s of [...best.values()].sort((a, b) => a.t1 - b.t1)) {
      const t0 = s.t0 + VOICE_SAMPLE_MARGIN_MS
      const t1 = Math.min(s.t1 - VOICE_SAMPLE_MARGIN_MS, t0 + VOICE_SAMPLE_MS)
      // Checked before slicing: a stretch shorter than the margins would give a negative end, which slice reads from the end.
      if (t1 - t0 < MIN_VOICE_SAMPLE_MS) continue
      const at = (ms: number) => Math.min(audio.length, Math.max(0, Math.round((ms / 1000) * SAMPLE_RATE)))
      const pcm = audio.slice(at(t0), at(t1))
      if (durationMs(pcm) < MIN_VOICE_SAMPLE_MS) continue
      // The most recent voice goes first: it is the likeliest to speak next.
      this.voices = [{ speaker: s.speaker, pcm }, ...this.voices.filter((v) => v.speaker !== s.speaker)]
    }
  }

}

/**
 * The model's ids to session speakers: a voice matching a recalled sample gets that voice's number, the
 * others provisional ids (-1, -2, ...) in the order they start speaking after `offset` (where the stream begins).
 */
function matchVoices(segments: VoiceSegment[], recalled: { speaker: number; pcm: Float32Array }[], offset: number): Map<number, number> {
  const pairs: { local: number; speaker: number; overlap: number }[] = []
  let at = 0
  for (const voice of recalled) {
    const end = at + durationMs(voice.pcm)
    const byLocal = new Map<number, number>()
    for (const s of segments) byLocal.set(s.speaker, (byLocal.get(s.speaker) ?? 0) + Math.max(0, Math.min(s.t1, end) - Math.max(s.t0, at)))
    for (const [local, overlap] of byLocal) if (overlap >= MIN_MATCH_MS) pairs.push({ local, speaker: voice.speaker, overlap })
    at = end
  }
  const ids = new Map<number, number>()
  const taken = new Set<number>()
  for (const p of pairs.sort((a, b) => b.overlap - a.overlap)) {
    if (ids.has(p.local) || taken.has(p.speaker)) continue
    ids.set(p.local, p.speaker)
    taken.add(p.speaker)
  }
  let provisional = -1
  for (const s of [...segments].filter((s) => s.t1 > offset).sort((a, b) => a.t0 - b.t0)) {
    if (!ids.has(s.speaker)) ids.set(s.speaker, provisional--)
  }
  return ids
}

/** Tokens into words: a token starting with a space starts a word, and a word is timed by its first letters. */
export function wordsOf(tokens: Token[]): Word[] {
  const words: (Word & { timed: boolean })[] = []
  for (const token of tokens) {
    if (!token.text) continue
    const visible = /\S/.test(token.text)
    const last = words[words.length - 1]
    if (!last || /^\s/.test(token.text)) words.push({ text: token.text, t0: token.t0, timed: visible })
    else {
      if (!last.timed && visible) {
        last.t0 = token.t0
        last.timed = true
      }
      last.text += token.text
    }
  }
  return words.filter((w) => clean(w.text) !== "").map(({ text, t0 }) => ({ text, t0 }))
}

/** Each word to the voice speaking at its time; a word in a gap goes to the nearest voice, else stays with the word before. */
function attribute(words: Word[], spoken: VoiceSegment[], fallback: number): Run[] {
  const speakers: (number | null)[] = words.map((w) => {
    const around = spoken.filter((s) => w.t0 >= s.t0 - WORD_TOLERANCE_MS && w.t0 <= s.t1 + WORD_TOLERANCE_MS)
    const inside = around.filter((s) => w.t0 >= s.t0 && w.t0 <= s.t1)
    // Two voices at once: the one that started last is taking over.
    const pick = (inside.length > 0 ? inside : around).sort((a, b) => b.t0 - a.t0)[0]
    if (pick) return pick.speaker
    let nearest: VoiceSegment | null = null
    let distance = Infinity
    for (const s of spoken) {
      const d = w.t0 < s.t0 ? s.t0 - w.t0 : w.t0 - s.t1
      if (d < distance) {
        distance = d
        nearest = s
      }
    }
    return nearest && distance <= NEAREST_VOICE_MS ? nearest.speaker : null
  })
  let current = speakers.find((s) => s !== null) ?? fallback
  const runs: Run[] = []
  words.forEach((word, i) => {
    current = speakers[i] ?? current
    const last = runs[runs.length - 1]
    if (last && last.speaker === current) last.words.push(word)
    else runs.push({ speaker: current, words: [word] })
  })
  return runs
}

/** Folds the blips (a word or two given to another voice) into a neighbouring turn, then joins what touches. */
function smooth(runs: Run[]): Run[] {
  let out = runs
  for (;;) {
    const i = out.length > 1 ? out.findIndex((r) => r.words.length < MIN_TURN_WORDS && r.words[r.words.length - 1].t0 - r.words[0].t0 < MIN_TURN_MS) : -1
    if (i < 0) return out
    const into = i > 0 ? i - 1 : 1
    const merged: Run = { speaker: out[into].speaker, words: i > 0 ? [...out[into].words, ...out[i].words] : [...out[i].words, ...out[into].words] }
    const rest = out.filter((_, j) => j !== i && j !== into)
    rest.splice(Math.min(i, into), 0, merged)
    out = []
    for (const r of rest) {
      const last = out[out.length - 1]
      if (last && last.speaker === r.speaker) last.words.push(...r.words)
      else out.push({ speaker: r.speaker, words: [...r.words] })
    }
  }
}

/**
 * Cuts `text` where each run of words after the first begins, counting letters and digits, so the speech
 * model's own spacing and punctuation stay. Null when the text and the words do not hold the same letters.
 */
export function cutText(text: string, runs: Word[][]): string[] | null {
  const sizes = runs.map((words) => words.reduce((n, w) => n + letterCount(w.text), 0))
  const total = sizes.reduce((a, b) => a + b, 0)
  if (Math.abs(letterCount(text) - total) > Math.max(3, total * 0.05)) return null
  const cuts: number[] = []
  for (let i = 0, before = 0; i < sizes.length - 1; i++) cuts.push((before += sizes[i]))
  const parts: string[] = []
  let start = 0
  let seen = 0
  for (let i = 0; i < text.length && parts.length < cuts.length; i++) {
    if (!/[\p{L}\p{N}]/u.test(text[i])) continue
    if (seen === cuts[parts.length]) {
      // Back to the start of the word this letter is in.
      let at = i
      while (at > start && !/\s/.test(text[at - 1])) at--
      parts.push(text.slice(start, at))
      start = at
    }
    seen++
  }
  parts.push(text.slice(start))
  const out = parts.map(clean)
  return out.length === runs.length && out.every(Boolean) ? out : null
}

/** `text` after its first `n` letters and digits, from the start of the word they end in or before. */
export function afterLetters(text: string, n: number): string {
  if (n <= 0) return text
  let seen = 0
  for (let i = 0; i < text.length; i++) {
    if (!/[\p{L}\p{N}]/u.test(text[i])) continue
    if (seen === n) {
      let at = i
      while (at > 0 && !/\s/.test(text[at - 1])) at--
      return clean(text.slice(at))
    }
    seen++
  }
  return ""
}

export function letterCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length
}

function clean(text: string): string {
  return text.replace(/<[a-z]{2}-[A-Z]{2}>/g, "").replace(/\s+/g, " ").trim()
}

function durationMs(pcm: Float32Array): number {
  return (pcm.length / SAMPLE_RATE) * 1000
}

function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

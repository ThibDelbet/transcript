import fs from "node:fs"
import path from "node:path"
import { EventEmitter } from "node:events"
import {
  DEFAULT_PROMPT,
  DEFAULT_SETTINGS,
  DEFAULT_SHORTCUTS,
  LANGUAGES,
  LEGACY_DEFAULT_SHORTCUTS,
  RETIRED_DEFAULT_SHORTCUTS,
  LEGACY_DEFAULT_SYSTEM_PROMPTS,
  type Prompt,
  type Settings,
  type SettingsView,
  type ShortcutAction
} from "../../shared/types"
import type { LanguageCode } from "../../shared/types"
import { resolveLocale } from "../../shared/i18n"

/**
 * Persistent JSON settings. One file, one object, atomic writes.
 */
export class SettingsStore extends EventEmitter {
  private data: Settings
  private shortcutConflicts: ShortcutAction[] = []

  constructor(
    private readonly file: string,
    private readonly meta: { version: string; platform: string; locale?: string } = { version: "0.0.0", platform: process.platform }
  ) {
    super()
    this.data = this.load()
  }

  get(): Settings {
    return { ...this.data, prompts: this.data.prompts.map((p) => ({ ...p })) }
  }

  update(patch: Partial<Settings>): Settings {
    const next = normalize({ ...this.data, ...patch })
    this.data = next
    this.persist()
    this.emit("change", this.get())
    return this.get()
  }

  onChange(listener: (settings: Settings) => void): () => void {
    this.on("change", listener)
    return () => this.off("change", listener)
  }

  /** The interface language: the system language when the app speaks it, else English. */
  uiLocale(): LanguageCode {
    return resolveLocale("auto", this.meta.locale ?? "en")
  }

  activePrompt(): Prompt {
    return this.data.prompts.find((p) => p.id === this.data.activePromptId) ?? this.data.prompts[0] ?? DEFAULT_PROMPT
  }

  /** Recorded by the shortcut manager; not persisted. */
  setShortcutConflicts(actions: ShortcutAction[]): void {
    this.shortcutConflicts = actions
    this.emit("conflicts", actions)
  }

  view(): SettingsView {
    const settings = this.get()
    return {
      ...settings,
      // The API key never leaves the main process.
      ownKey: settings.ownKey ? { baseUrl: settings.ownKey.baseUrl, model: settings.ownKey.model, hasKey: Boolean(settings.ownKey.key) } : null,
      version: this.meta.version,
      platform: this.meta.platform,
      uiLocale: this.uiLocale(),
      shortcutConflicts: [...this.shortcutConflicts]
    }
  }

  private load(): Settings {
    try {
      if (fs.existsSync(this.file)) {
        if (process.platform !== "win32") {
          // Tighten permissions even when no write is needed.
          try { fs.chmodSync(this.file, 0o600); fs.chmodSync(path.dirname(this.file), 0o700) }
          catch { console.warn("[settings] could not tighten existing settings permissions") }
        }
        const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<Settings> & { __v?: number }
        // v2: "microphone" used to be the silent default; nobody chose it. Move to mic + system.
        if ((raw.__v ?? 1) < 2 && raw.audioSource === "microphone") raw.audioSource = "both"
        // v4: answers and transcription in French.
        if ((raw.__v ?? 1) < 4) {
          raw.outputLanguage = "fr"
          raw.audioLanguage = "fr"
        }
        // v6: "always" was the default and answered every sentence; questions only is the default now.
        if ((raw.__v ?? 1) < 6 && raw.autoAnswer === "always") raw.autoAnswer = "questions"
        return normalize({ ...DEFAULT_SETTINGS, ...raw })
      }
    } catch (err) {
      console.error("[settings] failed to read settings, using defaults:", err)
    }
    // A new install transcribes French; the panel's Settings tab changes it.
    return normalize({ ...DEFAULT_SETTINGS })
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
      const tmp = `${this.file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify({ ...this.data, __v: SETTINGS_VERSION }, null, 2), { mode: 0o600 })
      if (process.platform !== "win32") fs.chmodSync(tmp, 0o600)
      fs.renameSync(tmp, this.file)
    } catch (err) {
      console.error("[settings] failed to write settings:", err)
    }
  }
}

/** v5: no account, install id or cloud transcription any more (their saved keys are dropped). v6: see load(). */
const SETTINGS_VERSION = 6

/** Keys earlier versions saved that mean nothing any more. */
const RETIRED_KEYS = ["deviceId", "cloud", "transcriptionEngine", "__v"]

export function normalize(input: Settings): Settings {
  const s = Object.fromEntries(Object.entries(input).filter(([key]) => !RETIRED_KEYS.includes(key))) as Settings
  const squash = (t: string) => t.replace(/\s+/g, " ").trim()
  const prompts = (Array.isArray(s.prompts) && s.prompts.length > 0
    ? s.prompts.filter((p) => p && typeof p.id === "string" && typeof p.content === "string")
    : [DEFAULT_PROMPT]
  ).map((p) =>
    // A prompt still on an earlier default follows the current one; edited prompts stay as they are.
    LEGACY_DEFAULT_SYSTEM_PROMPTS.some((old) => squash(p.content) === squash(old))
      ? {
          ...p,
          content: DEFAULT_PROMPT.content,
          // The upstream default came with no notes and an English title: bring the CV and the new title along.
          title: p.id === DEFAULT_PROMPT.id && p.title === "Meeting assistant" ? DEFAULT_PROMPT.title : p.title,
          notes: p.id === DEFAULT_PROMPT.id && !p.notes?.trim() ? DEFAULT_PROMPT.notes : p.notes
        }
      : p
  )
  if (prompts.length === 0) prompts.push({ ...DEFAULT_PROMPT })
  const activePromptId = prompts.some((p) => p.id === s.activePromptId) ? s.activePromptId : prompts[0].id
  const shortcuts = { ...DEFAULT_SHORTCUTS }
  for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]) {
    const v = s.shortcuts?.[key]
    // A shortcut still on an earlier default (Ctrl+Alt chords, Ctrl+C for chat) follows the current one;
    // custom ones stay.
    if (typeof v === "string" && v.trim() !== LEGACY_DEFAULT_SHORTCUTS[key] && v.trim() !== RETIRED_DEFAULT_SHORTCUTS[key]) shortcuts[key] = v.trim()
  }
  return {
    ...s,
    prompts: prompts.length > 0 ? prompts : [DEFAULT_PROMPT],
    activePromptId,
    shortcuts,
    ownKey:
      s.ownKey && typeof s.ownKey.baseUrl === "string" && /^https?:\/\//i.test(s.ownKey.baseUrl) && typeof s.ownKey.model === "string" && s.ownKey.model
        ? { baseUrl: s.ownKey.baseUrl, model: s.ownKey.model, key: typeof s.ownKey.key === "string" ? s.ownKey.key : "" }
        : null,
    outputLanguage: LANGUAGES.some((l) => l.code === s.outputLanguage) ? s.outputLanguage : "en",
    audioLanguage: LANGUAGES.some((l) => l.code === s.audioLanguage) ? s.audioLanguage : "en",
    suggestions: s.suggestions !== false,
    autoLaunch: s.autoLaunch === true,
    stealth: s.stealth !== false
  }
}

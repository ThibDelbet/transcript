import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { SettingsStore } from "../electron/services/settings"
import { DEFAULT_PROMPT } from "../shared/types"

const dirs: string[] = []
function tmpFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-ai-settings-"))
  dirs.push(dir)
  return path.join(dir, "settings.json")
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe("SettingsStore", () => {
  it("transcribes French on a new install, whatever the system language, and keeps a saved choice", () => {
    const file = tmpFile()
    const meta = { version: "1.2.9", platform: "win32", locale: "ru-RU" }
    expect(new SettingsStore(file, meta).get().audioLanguage).toBe("fr")
    new SettingsStore(file, meta).update({ audioLanguage: "en" })
    expect(new SettingsStore(file, { ...meta, locale: "de-DE" }).get().audioLanguage).toBe("en")
  })

  it("moves a settings file from before v4 to French once", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ outputLanguage: "en", audioLanguage: "en", __v: 3 }))
    const store = new SettingsStore(file)
    expect(store.get().outputLanguage).toBe("fr")
    expect(store.get().audioLanguage).toBe("fr")
    store.update({ outputLanguage: "en" })
    expect(new SettingsStore(file).get().outputLanguage).toBe("en")
  })

  it("starts from defaults and persists updates", () => {
    const file = tmpFile()
    const store = new SettingsStore(file)
    expect(store.get().outputLanguage).toBe("fr")
    store.update({ outputLanguage: "ru", stealth: false })
    const reloaded = new SettingsStore(file)
    expect(reloaded.get().outputLanguage).toBe("ru")
    expect(reloaded.get().stealth).toBe(false)
  })

  it("has suggestions off by default (1.2.5), and keeps them on where they were saved on", () => {
    const file = tmpFile()
    expect(new SettingsStore(file).get().suggestions).toBe(false)
    fs.writeFileSync(file, JSON.stringify({ outputLanguage: "ru", suggestions: true, __v: 2 }))
    expect(new SettingsStore(file).get().suggestions).toBe(true)
    const store = new SettingsStore(file)
    store.update({ suggestions: false })
    expect(new SettingsStore(file).get().suggestions).toBe(false)
  })

  it("drops what earlier versions saved for the account, the install id and cloud transcription", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ deviceId: "existing-device-id", cloud: { token: "fixture" }, transcriptionEngine: "cloud", outputLanguage: "de", __v: 4 }))
    const store = new SettingsStore(file)
    expect(Object.keys(store.get())).not.toContain("deviceId")
    expect(Object.keys(store.get())).not.toContain("cloud")
    expect(Object.keys(store.get())).not.toContain("transcriptionEngine")
    expect(store.get().outputLanguage).toBe("de")
    store.update({ suggestions: true })
    const saved = JSON.parse(fs.readFileSync(file, "utf8"))
    expect(saved.deviceId).toBeUndefined()
    expect(saved.cloud).toBeUndefined()
    expect(saved.__v).toBe(6)
  })
  it.skipIf(process.platform === "win32")("tightens an existing settings file without requiring an update", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ outputLanguage: "fr" }), { mode: 0o644 })
    fs.chmodSync(path.dirname(file), 0o755)
    new SettingsStore(file)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700)
  })
  it("normalizes malformed saved native boolean settings", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ deviceId: "existing-device-id", autoLaunch: "yes", stealth: null }))
    const store = new SettingsStore(file)
    expect(store.get().autoLaunch).toBe(false)
    expect(store.get().stealth).toBe(true)
  })

  it("never ends up without a prompt or with a dangling active id", () => {
    const store = new SettingsStore(tmpFile())
    store.update({ prompts: [], activePromptId: "nope" })
    expect(store.get().prompts).toEqual([DEFAULT_PROMPT])
    expect(store.get().activePromptId).toBe(DEFAULT_PROMPT.id)
    store.update({ prompts: [{ id: "a", title: "A", content: "x" }, { id: "b", title: "B", content: "y" }], activePromptId: "b" })
    expect(store.activePrompt().id).toBe("b")
    store.update({ prompts: [{ id: "a", title: "A", content: "x" }] })
    expect(store.activePrompt().id).toBe("a")
  })

  it("survives a corrupt file", () => {
    const file = tmpFile()
    fs.writeFileSync(file, "{not json")
    const store = new SettingsStore(file)
    expect(store.get().outputLanguage).toBe("fr")
  })

  it("recovers when every saved prompt is malformed", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ prompts: [null, { id: 5 }, { content: false }], activePromptId: "missing" }))
    const store = new SettingsStore(file)
    expect(store.activePrompt()).toEqual(DEFAULT_PROMPT)
  })

  it("notifies listeners", () => {
    const store = new SettingsStore(tmpFile())
    const seen: string[] = []
    const off = store.onChange((s) => seen.push(s.outputLanguage))
    store.update({ outputLanguage: "fr" })
    off()
    store.update({ outputLanguage: "de" })
    expect(seen).toEqual(["fr"])
  })
})

describe("prompt migration", () => {
  it("upgrades a saved copy of any earlier default, keeps custom prompts", async () => {
    const { LEGACY_DEFAULT_SYSTEM_PROMPTS, DEFAULT_SYSTEM_PROMPT } = await import("../shared/types")
    const { DEFAULT_PROMPT_NOTES } = await import("../shared/types")
    expect(LEGACY_DEFAULT_SYSTEM_PROMPTS).toHaveLength(9)
    for (const old of LEGACY_DEFAULT_SYSTEM_PROMPTS) {
      const file = tmpFile()
      fs.writeFileSync(file, JSON.stringify({
        prompts: [
          // Saved on Windows: CRLF line endings must not defeat the comparison.
          { id: "default", title: "Meeting assistant", content: old.replace(/\n/g, "\r\n") },
          { id: "mine", title: "Mine", content: "Answer like a pirate." }
        ],
        activePromptId: "default"
      }))
      const prompts = new SettingsStore(file).get().prompts
      expect(prompts[0].content).toBe(DEFAULT_SYSTEM_PROMPT)
      expect(prompts[0].notes).toBe(DEFAULT_PROMPT_NOTES)
      expect(prompts[0].title).toBe("Entretien dev Flutter")
      expect(prompts[1].content).toBe("Answer like a pirate.")
    }
  })
})

describe("shortcuts", () => {
  it("fills missing shortcuts from defaults and keeps overrides", () => {
    const store = new SettingsStore(tmpFile())
    store.update({ shortcuts: { chat: "Alt+X" } as never })
    expect(store.get().shortcuts.chat).toBe("Alt+X")
    expect(store.get().shortcuts.listen).toBe("CommandOrControl+L")
  })

  it("moves shortcuts still on the old Ctrl+Alt defaults to the plain Ctrl ones, keeping custom keys", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({
      shortcuts: { toggleAll: "CommandOrControl+Alt+B", chat: "CommandOrControl+Alt+C", listen: "Shift+F9", moveLeft: "CommandOrControl+Alt+Left" }
    }))
    const shortcuts = new SettingsStore(file).get().shortcuts
    expect(shortcuts.toggleAll).toBe("CommandOrControl+B")
    expect(shortcuts.chat).toBe("CommandOrControl+Shift+C")
    expect(shortcuts.moveLeft).toBe("CommandOrControl+Left")
    expect(shortcuts.listen).toBe("Shift+F9")
  })

  it("turns off the screen analysis shortcut left on a default, and keeps one chosen by hand", () => {
    for (const [saved, expected] of [["CommandOrControl+Enter", ""], ["CommandOrControl+Alt+Enter", ""], ["Alt+S", "Alt+S"]]) {
      const file = tmpFile()
      fs.writeFileSync(file, JSON.stringify({ shortcuts: { screenshot: saved } }))
      expect(new SettingsStore(file).get().shortcuts.screenshot).toBe(expected)
    }
    expect(new SettingsStore(tmpFile()).get().shortcuts.screenshot).toBe("")
  })
})

describe("logger", () => {
  it("writes lines and redacts secrets", async () => {
    const { Logger, redact } = await import("../electron/services/logger")
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-ai-log-"))
    dirs.push(dir)
    const file = path.join(dir, "app.log")
    const logger = new Logger(file, "debug", false)
    logger.info("audio", "capture started", { opened: ["microphone", "system"] })
    logger.error("chat", "failed", new Error("boom"))
    await new Promise((r) => setTimeout(r, 60))
    const text = fs.readFileSync(file, "utf8")
    expect(text).toContain("[audio] capture started")
    expect(text).toContain('"opened":["microphone","system"]')
    expect(text).toContain("ERROR [chat] failed Error: boom")

    expect(redact("Authorization: Bearer tok_7Qm3xLk9pZ2vT8nR4wYb6Hd1Fs5Ja0Ce")).not.toContain("Ja0Ce")
    expect(redact("key=sk-or-v1-0123456789abcdef01234567")).toBe("key=sk-or-v1-01…")
    expect(redact("nothing secret here")).toBe("nothing secret here")
  })
})

describe("auto-answer", () => {
  it("answers questions only on a new install", () => {
    expect(new SettingsStore(tmpFile()).get().autoAnswer).toBe("questions")
  })

  it("moves the old answer-everything default to questions once, then keeps the user's choice", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ autoAnswer: "always", __v: 5 }))
    const store = new SettingsStore(file)
    expect(store.get().autoAnswer).toBe("questions")
    store.update({ autoAnswer: "always" })
    expect(new SettingsStore(file).get().autoAnswer).toBe("always")
  })

  it("keeps the saved choice, from any earlier version", () => {
    const file = tmpFile()
    fs.writeFileSync(file, JSON.stringify({ autoAnswer: "questions", __v: 2 }))
    expect(new SettingsStore(file).get().autoAnswer).toBe("questions")
    const store = new SettingsStore(file)
    store.update({ autoAnswer: "off" })
    expect(new SettingsStore(file).get().autoAnswer).toBe("off")
  })
})

import { app, BrowserWindow, desktopCapturer, safeStorage, session as electronSession, shell } from "electron"
import fs from "node:fs"
import path from "node:path"
import { openOwnKeyForm, registerIpc } from "./ipc"
import { Logger, type LogLevel } from "./services/logger"
import { captureScreen } from "./services/capture"
import { ChatService } from "./services/chat"
import { Llm } from "./services/llm"
import { MeetingStore } from "./services/meetings"
import { ReportGenerator } from "./services/reports"
import { RecordingSession } from "./services/session"
import { AsrModel, DIARIZATION_MODEL } from "./services/asrModel"
import { SettingsStore } from "./services/settings"
import { savedTranscriptFile, TranscriptAutosave, writeTranscriptFile } from "./services/transcriptFiles"
import { setLocale } from "../shared/i18n"
import { DEFAULT_PROMPT } from "../shared/types"
import { SuggestionService } from "./services/suggestions"
import { OwnKeyService } from "./services/ownKey"
import { keychainBox, sealLegacyOwnKey } from "./services/secretBox"
import { ANTHROPIC_BASE_URL, isAnthropicUrl } from "./services/claude"
import type { SecretBox } from "./services/ownKey"
import { ShortcutManager } from "./shortcuts"
import { createTray } from "./tray"
import { WindowManager } from "./windows/WindowManager"
import { runSmokeTest } from "./smoke"

const APP_NAME = "Transcript AI"
/** Where this app kept its data and transcripts before it was renamed; moved over once. */
const PREVIOUS_NAME = "Meetingly Perso"
const PREVIOUS_TRANSCRIPTS = "Meetingly"

app.setName(APP_NAME)
if (process.env.TAI_SMOKE) {
  // Smoke runs use their own profile so they neither collide with a running app (single-instance lock)
  // nor touch its settings, meetings and models.
  app.setPath("userData", path.join(app.getPath("temp"), "transcript-ai-smoke"))
} else {
  moveOnce(path.join(app.getPath("appData"), PREVIOUS_NAME), path.join(app.getPath("appData"), APP_NAME))
  app.setPath("userData", path.join(app.getPath("appData"), APP_NAME))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  bootstrap()
}

function bootstrap(): void {
  app.commandLine.appendSwitch("disable-background-timer-throttling")
  process.on("uncaughtException", (err) => console.error("[main] uncaught:", err))
  process.on("unhandledRejection", (reason) => console.error("[main] unhandled rejection:", reason))


  const userData = app.getPath("userData")
  const logger = new Logger(path.join(userData, "logs", "transcript-ai.log"), (process.env.TAI_LOG_LEVEL as LogLevel) || "info")
  captureConsole(logger)
  logger.info("app", "starting", { version: app.getVersion(), platform: process.platform, electron: process.versions.electron, packaged: app.isPackaged })

  const settings = new SettingsStore(path.join(userData, "settings.json"), {
    version: app.getVersion(),
    platform: process.platform,
    // Smoke runs can render another interface language (TAI_SMOKE_LOCALE=ru) to check that the labels fit.
    locale: (process.env.TAI_SMOKE && process.env.TAI_SMOKE_LOCALE) || app.getLocale()
  })
  setLocale(settings.uiLocale())
  const box = keychainBox(safeStorage)
  const llm = new Llm(settings, box)
  const meetings = new MeetingStore(path.join(userData, "meetings.json"))
  const modelDir = path.resolve(process.env.TAI_MODEL_DIR || path.join(userData, "models"))
  const asrModel = new AsrModel(modelDir)
  const diarModel = new AsrModel(modelDir, DIARIZATION_MODEL)
  // Each session is also a .txt in Documents/Transcript AI (a temp folder for smoke runs).
  const documents = app.getPath("documents")
  if (!process.env.TAI_SMOKE) moveOnce(path.join(documents, PREVIOUS_TRANSCRIPTS), path.join(documents, APP_NAME))
  const transcriptDir = process.env.TAI_SMOKE ? path.join(userData, "transcripts") : path.join(documents, APP_NAME)
  let lastTranscript: string | null = null
  /** Each finished session's text file, by meeting id: its report is added there once ready. */
  const sessionFiles = new Map<string, string>()
  const reports = new ReportGenerator({
    llm,
    meetings,
    settings,
    // The report goes at the top of the session's text file, which takes the report's title.
    onDone: (meeting, before) => {
      const previous = sessionFiles.get(meeting.id) ?? savedTranscriptFile(transcriptDir, before)
      try {
        const file = writeTranscriptFile(transcriptDir, meeting, previous)
        sessionFiles.set(meeting.id, file)
        if (lastTranscript === previous) lastTranscript = file
        logger.info("reports", `report added to ${file}`)
      } catch (err) {
        logger.warn("reports", `could not add the report to the transcript file: ${(err as Error).message}`)
      }
    }
  })
  // While listening, the transcript so far is saved every minute into the file Finish completes.
  const autosave = new TranscriptAutosave(transcriptDir, () => session.draft())
  const openTranscripts = () => {
    fs.mkdirSync(transcriptDir, { recursive: true })
    void shell.openPath(transcriptDir)
  }
  // After Finish: the file manager opens with the new .txt selected.
  const transcripts = {
    reveal: () => (lastTranscript && fs.existsSync(lastTranscript) ? shell.showItemInFolder(lastTranscript) : openTranscripts())
  }
  const session = new RecordingSession({
    settings,
    meetings,
    reports,
    asrModel,
    diarModel,
    onFinished: (meeting) => {
      try {
        lastTranscript = autosave.finish(meeting)
        sessionFiles.set(meeting.id, lastTranscript)
        logger.info("session", `transcript saved to ${lastTranscript}`)
      } catch (err) {
        logger.warn("session", `could not save the transcript file: ${(err as Error).message}`)
      }
    },
    // Discard keeps nothing, including the minute-by-minute copy.
    onDiscarded: () => autosave.discard()
  })
  setInterval(() => {
    try {
      autosave.save()
    } catch (err) {
      logger.warn("session", `could not save the transcript so far: ${(err as Error).message}`)
    }
  }, 60_000)
  const windows = new WindowManager(path.join(__dirname, "preload.js"))
  const chat = new ChatService({
    settings,
    llm,
    session,
    capture: captureScreen,
    hideForCapture: () => windows.hideForCapture()
  })
  const suggestions = new SuggestionService({ settings, llm, session, chat })

  const shortcuts = new ShortcutManager({ settings, windows, session, chat })
  const ownKey = new OwnKeyService({ settings, box })

  let lastShortcuts = JSON.stringify(settings.get().shortcuts)
  const applySettings = () => {
    const s = settings.get()
    setLocale(settings.uiLocale())
    windows.setStealth(s.stealth)
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: s.autoLaunch })
    const serialized = JSON.stringify(s.shortcuts)
    if (serialized !== lastShortcuts) {
      lastShortcuts = serialized
      shortcuts.register()
    }
  }

  app.whenReady().then(() => {
    seedClaudeKey(settings, box, logger)
    seedProfile(settings, logger)
    try {
      sealLegacyOwnKey(settings, box)
    } catch {
      logger.warn("settings", "The existing API key needs an available OS keychain; the saved setting was retained.")
    }
    if (process.platform === "darwin") app.dock?.hide()
    installSystemAudioHandler()
    registerIpc({ settings, windows, session, chat, suggestions, meetings, reports, logger, ownKey, transcripts })
    instrument({ logger, settings, session, chat, windows })
    applySettings()
    settings.onChange(applySettings)
    // A new meeting language applies at once, mid-session too.
    settings.onChange(() => session.syncEngine())
    // A meeting left mid-report by a crash or a quit would sit on "processing" forever.
    void reports.resumeUnfinished()
    windows.createMain()
    createTray(windows, settings, {
      openLogs: () => shell.showItemInFolder(logger.file),
      openTranscripts,
      ownKey: () => openOwnKeyForm(windows)
    })
    shortcuts.register()
    // The speaker model (splits the system audio by voice) comes after the speech model, in the background too.
    const fetchSpeakerModel = () => {
      if (diarModel.isReady()) return
      void diarModel.ensure().then(
        () => logger.info("asr", "speaker model ready"),
        (err) => logger.warn("asr", "speaker model download failed", err)
      )
    }
    // Fetch the on-device speech model in the background so the first Listen does not wait for it.
    if (!process.env.TAI_SMOKE) {
      if (asrModel.isReady()) fetchSpeakerModel()
      else {
        let last = -10
        asrModel.on("progress", (p: number) => {
          if (p >= last + 10) {
            last = p
            logger.info("asr", `model download ${p}%`)
          }
        })
        void asrModel.ensure().then(
          () => {
            logger.info("asr", "model ready")
            fetchSpeakerModel()
          },
          (err) => logger.warn("asr", "model download failed", err)
        )
      }
    }

    // TAI_AUTOSTART=listen opens the live transcript and starts recording once the windows are up
    // (manual testing; the user stops it from the toolbar).
    if (process.env.TAI_AUTOSTART === "listen" && !process.env.TAI_SMOKE) {
      setTimeout(() => {
        windows.showPanel("transcript")
        session.start().then(
          () => logger.info("app", "autostart: recording"),
          (err) => logger.warn("app", "autostart failed", err)
        )
      }, 2500)
    }
    if (process.env.TAI_SMOKE) void runSmokeTest(process.env.TAI_SMOKE, { windows, chat, session, settings, asrModel })
  })

  app.on("second-instance", () => windows.centerMain())
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) windows.createMain()
    else windows.centerMain()
  })
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit()
  })
  app.on("will-quit", () => {
    logger.info("app", "quitting")
    shortcuts.unregister()
    // Quitting mid-session saves it like Finish: the meeting and its .txt now, the report on the next start
    // (reports.resumeUnfinished). Smoke runs end with a quit and must leave nothing behind.
    if (process.env.TAI_SMOKE) session.cancel()
    else void session.finish()
  })
}

/**
 * Moves a folder to its new name, once: only when the new one does not exist yet. A failure leaves both
 * where they are (the app then starts with a fresh one).
 */
function moveOnce(from: string, to: string): void {
  try {
    if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to)
  } catch (err) {
    console.warn(`[app] could not move ${from} to ${to}:`, (err as Error).message)
  }
}

/** Everything already written with console.* lands in the log file too. */
function captureConsole(logger: Logger): void {
  const scopeOf = (args: unknown[]): { scope: string; message: string } => {
    const first = typeof args[0] === "string" ? args[0] : ""
    const match = first.match(/^\[([a-z-]+)\]\s*(.*)$/i)
    const rest = args.slice(1).map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === "string" ? a : safeJson(a)))
    if (match) return { scope: match[1], message: [match[2], ...rest].filter(Boolean).join(" ") }
    return { scope: "main", message: [first || safeJson(args[0]), ...rest].filter(Boolean).join(" ") }
  }
  for (const level of ["log", "info", "warn", "error"] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      const { scope, message } = scopeOf(args)
      logger[level === "log" ? "info" : level](scope, message)
      original(...args)
    }
  }
}

interface InstrumentDeps {
  logger: Logger
  settings: SettingsStore
  session: RecordingSession
  chat: ChatService
  windows: WindowManager
}

/** Log the lifecycle events that matter when diagnosing a session afterwards. */
function instrument({ logger, settings, session, chat, windows }: InstrumentDeps): void {
  let lastStatus = ""
  session.on("state", (state) => {
    if (state.status === lastStatus) return
    lastStatus = state.status
    logger.info("session", `status ${state.status}`, {
      connected: state.connected,
      source: state.audioSource,
      device: state.audioDeviceId || "default",
      notice: state.notice
    })
  })
  session.on("utterance", (u) => logger.info("session", "utterance", { speaker: u.speaker, chars: u.text.length }))
  chat.on("message", (m) => logger.info("chat", `${m.role}/${m.kind}`, { chars: m.text.length }))
  chat.on("busy", (busy) => logger.debug("chat", `busy ${busy}`))
  settings.onChange((s) =>
    logger.info("settings", "changed", {
      source: s.audioSource,
      device: s.audioDeviceId || "default",
      autoAnswer: s.autoAnswer,
      answerLength: s.answerLength,
      audioLanguage: s.audioLanguage,
      outputLanguage: s.outputLanguage,
      stealth: s.stealth
    })
  )

  // Renderer console output (audio capture warnings live there) goes to the same file.
  const attach = (kind: string, contents: Electron.WebContents) => {
    contents.on("console-message", (event) => {
      const line = `${event.message} (${path.basename(event.sourceId)}:${event.lineNumber})`
      if (event.level === "error") logger.error(`renderer:${kind}`, line)
      else if (event.level === "warning") logger.warn(`renderer:${kind}`, line)
      else if (/\[(audio|session|chat)\]/.test(event.message)) logger.info(`renderer:${kind}`, event.message)
    })
    contents.on("render-process-gone", (_e, details) => logger.error(`renderer:${kind}`, "process gone", details))
  }
  windows.on("created", (kind: string, contents: Electron.WebContents) => attach(kind, contents))
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * Answers the renderer's getDisplayMedia({audio: true}) with system audio, without
 * showing a picker. The "video" half is the requesting window's own frame: we never
 * use the video, and a screen source would go through Windows Graphics Capture,
 * which refuses elevated processes and exclusive-fullscreen sessions (E_ACCESSDENIED).
 * Windows: Chromium loopback. macOS 13+: CoreAudio tap (needs the
 * NSAudioCaptureUsageDescription plist key, set in package.json build.mac.extendInfo).
 * Linux: no loopback here; the renderer uses PulseAudio monitor devices instead.
 */
function installSystemAudioHandler(): void {
  electronSession.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      const frame = request.frame && !request.frame.isDestroyed?.() ? request.frame : null
      if (frame) {
        callback({ video: frame, audio: "loopback" })
        return
      }
      desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } })
        .then((sources) => callback(sources.length ? { video: sources[0], audio: "loopback" } : {}))
        .catch((err) => {
          console.warn("[audio] display media request failed:", err)
          callback({})
        })
    },
    { useSystemPicker: false }
  )
}

/**
 * A personal file kept out of git: in app/ when run from the sources, else in the app's data folder, where an
 * installed app finds it (%APPDATA%\Transcript AI on Windows, ~/Library/Application Support/Transcript AI on macOS).
 */
function personalFile(name: string): string | null {
  for (const dir of [app.getAppPath(), app.getPath("userData")]) {
    const file = path.join(dir, name)
    if (fs.existsSync(file)) return file
  }
  return null
}

/**
 * Your background (CV, job description) from profile.local.md (see personalFile): it fills the default prompt's
 * notes when they are empty, so a new install knows who you are without the repository holding it.
 */
function seedProfile(settings: SettingsStore, logger: Logger): void {
  try {
    const file = personalFile("profile.local.md")
    if (!file) return
    const notes = fs.readFileSync(file, "utf8").trim()
    const { prompts } = settings.get()
    const target = prompts.find((p) => p.id === DEFAULT_PROMPT.id)
    if (!notes || !target || target.notes?.trim()) return
    settings.update({ prompts: prompts.map((p) => (p.id === target.id ? { ...p, notes } : p)) })
    logger.info("settings", "profile loaded from profile.local.md", { chars: notes.length })
  } catch (err) {
    logger.warn("settings", "could not read profile.local.md", (err as Error).message)
  }
}

/**
 * Takes ANTHROPIC_API_KEY (and CLAUDE_MODEL) from .env.local (see personalFile) and uses Claude.
 * Applies when no key is set, or when a saved Claude key differs from the file (the key was rotated).
 * A key for another provider is left alone.
 * The key is saved in plain text for a moment; sealLegacyOwnKey encrypts it with the OS keychain right after.
 */
function seedClaudeKey(settings: SettingsStore, box: SecretBox, logger: Logger): void {
  try {
    const file = personalFile(".env.local")
    if (!file) return
    const text = fs.readFileSync(file, "utf8")
    const match = text.match(/^\s*ANTHROPIC_API_KEY\s*=\s*"?([^"\s]+)"?\s*$/m)
    if (!match) return
    const saved = settings.get().ownKey
    if (saved) {
      if (!isAnthropicUrl(saved.baseUrl)) return
      let current = ""
      try {
        current = saved.key ? box.decrypt(saved.key) : ""
      } catch {
        // Unreadable saved key: replace it with the file's.
      }
      if (current === match[1]) return
    }
    const model = text.match(/^\s*CLAUDE_MODEL\s*=\s*"?([^"\s]+)"?\s*$/m)?.[1] ?? saved?.model ?? "claude-opus-5-5"
    settings.update({ ownKey: { baseUrl: ANTHROPIC_BASE_URL, model, key: match[1] } })
    logger.info("settings", "Claude key loaded from .env.local", { model })
  } catch (err) {
    logger.warn("settings", "could not read .env.local", (err as Error).message)
  }
}

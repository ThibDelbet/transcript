import { app, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from "electron"
import type { InvokeChannel, InvokeMap } from "../../shared/ipc"
import type { ChatService } from "../services/chat"
import { CV_EXTENSIONS } from "../services/cv"
import type { OwnKeyService } from "../services/ownKey"
import type { Logger } from "../services/logger"
import type { MeetingStore } from "../services/meetings"
import type { ProfileService } from "../services/profile"
import type { ReportGenerator } from "../services/reports"
import type { RecordingSession } from "../services/session"
import type { SettingsStore } from "../services/settings"
import type { SuggestionService } from "../services/suggestions"
import { suggestionsVisible } from "../../shared/types"
import { t } from "../../shared/i18n"
import { conversationToCopy } from "../../shared/conversation"
import { SUGGESTIONS_EXTRA } from "../windows/config"
import type { WindowManager } from "../windows/WindowManager"
import { rendererSettingsPatch, trustedFrame } from "./guard"

export interface IpcDeps {
  settings: SettingsStore
  windows: WindowManager
  session: RecordingSession
  chat: ChatService
  suggestions: SuggestionService
  meetings: MeetingStore
  reports: ReportGenerator
  logger: Logger
  ownKey: OwnKeyService
  profile: ProfileService
  transcripts: { reveal: () => void }
}

type Handler<K extends InvokeChannel> = (
  event: IpcMainInvokeEvent,
  ...args: Parameters<InvokeMap[K]>
) => ReturnType<InvokeMap[K]> | Promise<ReturnType<InvokeMap[K]>>

/** Typed `ipcMain.handle`. Errors are logged once and rejected to the renderer as plain messages. */
function registerHandler<K extends InvokeChannel>(channel: K, fn: Handler<K>, windows: WindowManager): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      if (!trustedFrame(Boolean(windows.kindOf(event.sender)), event.senderFrame, event.sender.mainFrame)) {
        throw new Error("Untrusted IPC sender")
      }
      return await fn(event, ...(args as Parameters<InvokeMap[K]>))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (channel !== "session:audio") console.error(`[ipc] ${channel}: ${message}`)
      throw new Error(message)
    }
  })
}

let ownKeyFormPending = false

/** The tray's "API key…": the panel on Answers with the API key form open. */
export function openOwnKeyForm(windows: WindowManager): void {
  ownKeyFormPending = true
  windows.showPanel("answers")
  windows.send("chat", "ownkey:open", undefined)
}

export function registerIpc(deps: IpcDeps): void {
  const { settings, windows, session, chat, suggestions, meetings, logger, ownKey, profile, transcripts } = deps
  const handle = <K extends InvokeChannel>(channel: K, fn: Handler<K>) => registerHandler(channel, fn, windows)

  // Settings
  handle("settings:get", () => settings.view())
  handle("settings:update", (_e, patch) => {
    settings.update(rendererSettingsPatch(patch))
    return settings.view()
  })

  // Windows
  handle("windows:state", () => windows.state())
  handle("windows:show", (_e, kind) => windows.show(kind))
  handle("windows:hide", (_e, kind) => windows.hide(kind))
  handle("windows:toggle", (_e, kind) => windows.toggle(kind))
  handle("windows:toggle-all", () => windows.toggleAll())
  handle("panel:show", (_e, tab) => windows.showPanel(tab))
  handle("panel:toggle", (_e, tab) => windows.togglePanel(tab))
  handle("panel:set-tab", (_e, tab) => windows.setPanelTab(tab))
  handle("windows:fit", (e, size) => {
    const kind = windows.kindOf(e.sender)
    if (kind) windows.fit(kind, size.width, size.height)
  })
  handle("windows:drag", (_e, step) => {
    if (!step || !["start", "move", "end"].includes(step.phase)) return
    windows.dragMain(step.phase)
  })
  handle("transcripts:reveal", () => transcripts.reveal())
  handle("transcripts:copy", () => {
    const text = conversationToCopy(session.conversation(), meetings.list())
    if (!text) return false
    clipboard.writeText(text)
    return true
  })
  handle("app:quit", () => app.quit())
  handle("app:open-logs", () => {
    shell.showItemInFolder(logger.file)
  })
  handle("app:log", (_e, entry) => {
    // Renderer-side diagnostics land in the same file, in order.
    logger[entry.level]?.(`ui:${entry.scope}`, entry.message, entry.data)
  })

  // Recording session
  handle("session:state", () => session.state())
  handle("session:start", () => session.start())
  handle("session:pause", () => session.pause())
  handle("session:resume", () => session.resume())
  handle("session:finish", () => session.finish())
  handle("session:cancel", () => session.cancel())
  handle("session:audio", (_e, pcm16) => session.sendAudio(pcm16))
  handle("session:transcript", () => session.transcriptText())
  handle("session:last-utterance", () => session.getLastUtterance())

  // Chat
  handle("chat:history", () => chat.getHistory())
  handle("chat:send", (_e, text) => {
    // Fire and forget: the reply streams back through events.
    void chat.send(text)
  })
  handle("chat:answer-last", () => chat.answerLast())
  handle("chat:clear", () => chat.clear())
  handle("chat:screenshot", (_e, prompt) => chat.screenshot(prompt))

  // Suggestions rail
  handle("suggestions:state", () => suggestions.state())
  handle("suggestions:refresh", () => {
    void suggestions.refresh()
  })
  handle("suggestions:use", (_e, id) => {
    // The answer lands in the Answers tab: show it, even when the transcript tab was open.
    if (suggestions.use(id)) windows.showPanel("answers")
  })

  // The AI endpoint and its key
  handle("ownkey:models", (_e, input) => ownKey.models(input))
  handle("ownkey:save", async (_e, input) => {
    await ownKey.save(input)
    return settings.view()
  })
  handle("ownkey:pending", () => {
    const pending = ownKeyFormPending
    ownKeyFormPending = false
    return pending
  })
  handle("ownkey:show", () => openOwnKeyForm(windows))
  handle("ownkey:clear", () => {
    ownKey.clear()
    return settings.view()
  })

  // Your profile, from a CV.
  handle("profile:state", () => profile.state())
  handle("profile:import", async () => {
    if (profile.busy()) return profile.state()
    // The file dialog hangs off the panel, which then shows the progress.
    if (!windows.isVisible("chat")) windows.showPanel("answers")
    const panel = windows.get("chat")
    const options: OpenDialogOptions = { title: t("Choose your CV"), properties: ["openFile"], filters: [{ name: "CV", extensions: CV_EXTENSIONS }] }
    logger.info("profile", "asking for a CV file")
    const picked = panel ? await dialog.showOpenDialog(panel, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) {
      logger.info("profile", "no CV file chosen")
      return profile.state()
    }
    return profile.importCv(picked.filePaths[0])
  })
  handle("profile:save", (_e, text) => {
    if (typeof text !== "string" || text.length > 100_000) throw new Error("Invalid profile")
    profile.save(text)
  })
  handle("profile:clear", () => profile.clear())

  /** The panel is wider while the suggestions rail shows (during a session, setting on). */
  const fitPanel = () => windows.setPanelExtra(suggestionsVisible(settings.get(), session.state().status) ? SUGGESTIONS_EXTRA : 0)

  // Push events from services to every window.
  session.on("state", (state) => {
    fitPanel()
    // Audio capture lives in the panel: it must exist (shown or not) whenever a session runs.
    if (state.status !== "idle") windows.ensure("chat")
    else suggestions.reset()
    windows.broadcast("session:state", state)
  })
  session.on("transcript", (event) => windows.broadcast("session:transcript", event))
  session.on("utterance", (utterance) => {
    windows.broadcast("session:utterance", utterance)
    void chat.autoAnswer(utterance)
    suggestions.onUtterance()
  })
  // A pause mid-utterance: the question may be finished while its speaker goes straight on.
  session.on("pause", (heard) => void chat.earlyAnswer(heard))
  suggestions.on("state", (state) => windows.broadcast("suggestions:state", state))
  chat.on("message", (message) => windows.broadcast("chat:message", message))
  chat.on("updated", (message) => windows.broadcast("chat:updated", message))
  profile.on("state", (state) => windows.broadcast("profile:state", state))
  // A hands-free answer is useless if the chat window is hidden.
  // Background: never un-hides the app on its own; the answer waits in chat until the user shows it.
  chat.on("auto-answer", () => windows.showPanel("answers", { background: true }))
  chat.on("chunk", (chunk) => windows.send("chat", "chat:chunk", chunk))
  chat.on("busy", (busy) => windows.broadcast("chat:busy", busy))
  chat.on("cleared", () => windows.broadcast("chat:cleared", undefined))
  meetings.on("changed", () => windows.broadcast("meetings:changed", undefined))
  windows.on("state", (state) => windows.broadcast("windows:state", state))
  settings.onChange(() => {
    fitPanel()
    // Turned on mid-session: start from what was said so far.
    if (suggestionsVisible(settings.get(), session.state().status)) suggestions.onUtterance()
    windows.broadcast("settings:changed", settings.view())
    // Session state carries the audio source, so the recording window restarts
    // its capture when the source or device changes mid-session.
    windows.broadcast("session:state", session.state())
  })
  settings.on("conflicts", () => windows.broadcast("settings:changed", settings.view()))
}

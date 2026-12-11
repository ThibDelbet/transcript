import { app, BrowserWindow, clipboard, screen } from "electron"
import { spawn } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { AsrModel, DIARIZATION_MODEL } from "./services/asrModel"
import { LocalAsrSocket } from "./services/localAsr"
import { profileOf, type AudioSource, type SessionState, type WindowKind } from "../shared/types"
import type { ChatService } from "./services/chat"
import type { ProfileService } from "./services/profile"
import { MeetingStore } from "./services/meetings"
import { t } from "../shared/i18n"
import type { ReportGenerator } from "./services/reports"
import { RecordingSession } from "./services/session"
import { SettingsStore } from "./services/settings"
import type { WindowManager } from "./windows/WindowManager"
import { SUGGESTIONS_EXTRA, UI_ZOOM } from "./windows/config"
import { copySelection } from "./copy"
import { openOwnKeyForm } from "./ipc"

const KINDS: WindowKind[] = ["main", "chat"]

interface SmokeDeps {
  windows: WindowManager
  chat: ChatService
  session: RecordingSession
  settings: SettingsStore
  asrModel: AsrModel
  profile: ProfileService
}

/**
 * Self checks driven by the TAI_SMOKE env var:
 *   "1"       open every window, collect renderer errors, print a JSON report, exit.
 *   "chat"    same, plus one real chat round-trip with the configured API key.
 *   "listen"  same, plus a real listening session with the microphone and with
 *             system audio: the transcription socket must open and the renderer
 *             must keep the session in "recording" (capture errors pause it).
 *   "visual"  open every window with content protection off and stay running
 *             so the screen can be captured.
 *   "answers" auto-answer against the real model: English and Russian questions must get
 *             direct answers, small talk must be skipped (nothing shown in chat).
 *   "shots"   capture the toolbar and every panel tab (with sample answers) as PNGs into
 *             TAI_SMOKE_SHOTS. capturePage works even with content protection on.
 *   "demo"    frames of answers streaming in the panel, for a demo animation (see demoFrames).
 *   "copy"    selecting an answer in the panel and pressing Ctrl+C copies it (the Ctrl+C shortcut must not
 *             swallow the copy); nothing selected means the copy path declines. Restores the clipboard.
 *   "hide"    hide everything with the toolbar eye button, bring it back every way a user can, use the chat button.
 *   "hardware" the same with the real cursor and a real Ctrl+B, starting like a real launch (no panel yet). Moves
 *             the cursor: for an unattended machine (the UI test workflow), not a desk someone is using.
 *   "ownkey"  the API key flow in the real panel against a fake local endpoint (see ownKeySmoke).
 *   "asr"     on-device transcription: stream TAI_SMOKE_WAV (16 kHz mono, played on the TAI_SMOKE_SIDE
 *             channel, default "them") through the
 *             speech worker in real time and report partials, finals and latency. With TAI_SMOKE_DIAR=1 the
 *             speaker model runs too, and the finals must come from at least TAI_SMOKE_SPEAKERS voices (default 2).
 *   "switch"  the meeting language changes mid-session with the real on-device engine: TAI_SMOKE_WAV (English)
 *             plays, the language switches to Russian, TAI_SMOKE_WAV2 (Russian) plays (see switchSmoke).
 *   "profile" a sample CV, printed to PDF by Chromium, becomes the profile (see profileSmoke).
 */
export async function runSmokeTest(mode: string, { windows, chat, session, settings, asrModel, profile }: SmokeDeps): Promise<void> {
  const errors: string[] = []
  const loaded = new Set<WindowKind>()

  const attach = (kind: WindowKind) => {
    const win = windows.get(kind)
    if (!win) return
    win.webContents.on("console-message", (event) => {
      if (event.level === "error") errors.push(`[${kind}] ${event.message} (${event.sourceId}:${event.lineNumber})`)
    })
    win.webContents.on("did-fail-load", (_e, code, desc) => errors.push(`[${kind}] did-fail-load ${code} ${desc}`))
    win.webContents.on("render-process-gone", (_e, details) => errors.push(`[${kind}] renderer gone: ${details.reason}`))
    win.webContents.on("did-finish-load", () => loaded.add(kind))
  }

  attach("main")
  // "hardware" starts like a real launch: only the toolbar exists; the panel is created the first time it opens.
  const fresh = mode === "hardware"
  for (const kind of KINDS) {
    if (kind !== "main" && !fresh) {
      windows.show(kind)
      attach(kind)
    }
  }
  if (mode === "visual") windows.setStealth(false)

  await sleep(mode === "visual" ? 3000 : 6000)

  let chatProbe: { ok: boolean; reply?: string; error?: string; ms: number } | undefined
  if (mode === "chat") {
    const started = Date.now()
    const done = new Promise<{ ok: boolean; reply?: string; error?: string }>((resolve) => {
      chat.once("message", () => {
        chat.once("message", (m) => resolve(m.kind === "error" ? { ok: false, error: m.text } : { ok: true, reply: m.text }))
      })
    })
    await chat.send("Reply with exactly three words confirming you work.")
    chatProbe = { ...(await Promise.race([done, sleep(45000).then(() => ({ ok: false, error: "timeout" }))])), ms: Date.now() - started }
  }

  const listenProbe: Record<string, { ok: boolean; status: string; connected: boolean; notice: string | null; transcript?: string; heardPhrase?: boolean }> = {}
  if (mode === "listen") {
    const original = settings.get()
    for (const source of ["microphone", "system", "both"] as AudioSource[]) {
      settings.update({ audioSource: source, audioDeviceId: "", autoAnswer: "off" })
      try {
        await session.start()
        await sleep(2500)
        // System audio: play a known phrase through the speakers and expect it in the transcript.
        const spoke = source !== "microphone" ? await speakOnWindows(TEST_PHRASE) : false
        await sleep(spoke ? 9000 : 6000)
        const state = session.state()
        const transcript = session.transcriptText()
        // Diarization may split one sentence across speaker lines; compare words only.
        const words = transcript.toLowerCase().replace(/speaker \d+:/g, " ").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ")
        const heardPhrase = spoke ? words.includes("purple elephant") : undefined
        listenProbe[source] = {
          ok: state.status === "recording" && state.connected && heardPhrase !== false,
          status: state.status,
          connected: state.connected,
          notice: state.notice,
          transcript: transcript.slice(0, 200),
          heardPhrase
        }
      } catch (err) {
        listenProbe[source] = { ok: false, status: "error", connected: false, notice: (err as Error).message }
      }
      session.cancel()
      await sleep(1000)
    }
    settings.update({ audioSource: original.audioSource, audioDeviceId: original.audioDeviceId, autoAnswer: original.autoAnswer })
  }

  if (mode === "shots") await shots(windows, settings, process.env.TAI_SMOKE_SHOTS || app.getPath("temp"))
  if (mode === "demo") await demoFrames(windows, process.env.TAI_SMOKE_SHOTS || app.getPath("temp"))

  let answersProbe: Record<string, unknown> & { ok: boolean } | undefined
  if (mode === "answers") answersProbe = await answersSmoke(chat, settings)

  let copyProbe: Record<string, unknown> & { ok: boolean } | undefined
  if (mode === "copy") copyProbe = await copySmoke(windows)

  let hideProbe: Record<string, unknown> & { ok: boolean } | undefined
  if (mode === "hide") hideProbe = await hideSmoke(windows)
  if (mode === "hardware") hideProbe = await hardwareSmoke(windows)

  let ownKeyProbe: Record<string, unknown> & { ok: boolean } | undefined
  if (mode === "ownkey") ownKeyProbe = await ownKeySmoke(windows, chat, settings)

  let asrProbe: Record<string, unknown> & { ok: boolean } | undefined
  if (mode === "asr") asrProbe = await asrSmoke(asrModel, process.env.TAI_SMOKE_WAV ?? "", process.env.TAI_SMOKE_LANG ?? "en-US")
  if (mode === "switch") asrProbe = await switchSmoke(asrModel)

  let profileProbe: Record<string, unknown> & { ok: boolean } | undefined
  if (mode === "profile") profileProbe = await profileSmoke(windows, profile, settings)

  const report = {
    mode,
    ok:
      errors.length === 0 &&
      loaded.size === (fresh ? 1 : KINDS.length) &&
      (chatProbe?.ok ?? true) &&
      Object.values(listenProbe).every((p) => p.ok) &&
      (asrProbe?.ok ?? true) &&
      (copyProbe?.ok ?? true) &&
      (ownKeyProbe?.ok ?? true) &&
      (hideProbe?.ok ?? true) &&
      (profileProbe?.ok ?? true) &&
      (answersProbe?.ok ?? true),
    loaded: [...loaded],
    windows: Object.fromEntries(
      KINDS.map((k) => {
        const win = windows.get(k)
        return [k, win ? { visible: win.isVisible(), bounds: win.getBounds() } : null]
      })
    ),
    chat: chatProbe,
    listen: mode === "listen" ? listenProbe : undefined,
    asr: asrProbe,
    copy: copyProbe,
    ownKey: ownKeyProbe,
    hide: hideProbe,
    answers: answersProbe,
    profile: profileProbe,
    errors
  }
  console.log(`SMOKE_REPORT ${JSON.stringify(report)}`)
  if (mode !== "visual") app.exit(report.ok ? 0 : 1)
}

/**
 * Copying from the panel. The first checks call the copy path directly; the last one presses a real Ctrl+C
 * (SendKeys), which goes through the global shortcut exactly as when the user types it.
 */
async function copySmoke(windows: WindowManager): Promise<Record<string, unknown> & { ok: boolean }> {
  const saved = await clipboard.readText()
  const steps: Record<string, unknown> = {}
  const answer = "Sharding splits one database"
  try {
    windows.showPanel("answers")
    await sleep(1200)
    windows.send("chat", "chat:message", {
      id: "c1",
      role: "assistant",
      kind: "auto",
      text: "**Sharding splits one database into many by key.**\n- Pick a stable shard key\n- Route queries by key",
      timestamp: Date.now()
    })
    const panel = windows.get("chat")
    if (!panel) return { ok: false, steps, error: "no panel" }
    // The panel may still be loading: wait until the answer is on screen.
    for (let i = 0; i < 25; i++) {
      if (await panel.webContents.executeJavaScript("document.querySelectorAll('.md').length > 0").catch(() => false)) break
      await sleep(200)
    }
    panel.focus()
    await sleep(300)
    await clipboard.writeText("before")
    await panel.webContents.executeJavaScript("window.getSelection().removeAllRanges(); true")
    steps.noSelectionCopies = await copySelection(panel)
    const select =
      "(() => { const el = [...document.querySelectorAll('.md')].pop(); const r = document.createRange(); r.selectNodeContents(el); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString() })()"
    steps.selected = String(await panel.webContents.executeJavaScript(select)).slice(0, 60)
    const focused = BrowserWindow.getFocusedWindow()
    steps.focusedWindow = focused ? windows.kindOf(focused.webContents) : null
    steps.direct = await copySelection(panel)
    await sleep(200)
    steps.clipboardAfterDirect = (await clipboard.readText()).slice(0, 60)
    const directOk = steps.direct === true && (await clipboard.readText()).includes(answer)

    // Ctrl+C typed into the window itself (Chromium's own copy, now that Ctrl+C is no global shortcut).
    await clipboard.writeText("before")
    await panel.webContents.executeJavaScript(select)
    panel.webContents.sendInputEvent({ type: "keyDown", keyCode: "C", modifiers: ["control"] })
    panel.webContents.sendInputEvent({ type: "keyUp", keyCode: "C", modifiers: ["control"] })
    await sleep(500)
    steps.clipboardAfterWindowKey = (await clipboard.readText()).slice(0, 60)
    const windowKeyOk = (await clipboard.readText()).includes(answer)

    // The real key press, through Windows (and the global shortcut, if one is bound to Ctrl+C).
    let keyOk: boolean | undefined
    if (process.platform === "win32") {
      await clipboard.writeText("before")
      await panel.webContents.executeJavaScript(select)
      steps.focusedBeforeKey = panel.isFocused()
      await sendKeys("^c")
      await sleep(800)
      steps.clipboardAfterKey = (await clipboard.readText()).slice(0, 60)
      steps.panelVisibleAfterKey = panel.isVisible()
      keyOk = (await clipboard.readText()).includes(answer) && panel.isVisible()
    }
    // Informational: a smoke run started in the background is often not the OS foreground window, so a
    // synthetic key press may land elsewhere. The two checks above cover both ways Ctrl+C copies.
    return { ok: steps.noSelectionCopies === false && directOk && windowKeyOk, windowKey: windowKeyOk, keyPress: keyOk, steps }
  } catch (err) {
    return { ok: false, steps, error: (err as Error).message }
  } finally {
    await clipboard.writeText(saved)
  }
}

/** Types keys into whatever has focus (Windows), as a person would. */
function sendKeys(keys: string): Promise<void> {
  return new Promise((resolve) => {
    const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", windowsHide: true })
    child.on("error", () => resolve())
    child.on("exit", () => resolve())
  })
}

const TEST_PHRASE = "The purple elephant is testing system audio capture."

/** Render sample content into the panel and save each window as a PNG (with alpha) plus its bounds. */
async function shots(windows: WindowManager, settings: SmokeDeps["settings"], dir: string): Promise<void> {
  const now = Date.now()
  // Suggestions start off (1.2.5); the shots show the rail, so turn them on (smoke runs use a throwaway settings folder).
  settings.update({ suggestions: true })
  // Two interviewers ask; each answer shows who asked what (the colours follow the voices).
  const sample = [
    { id: "s1", role: "user", kind: "auto", text: "C'est quoi Kafka, et à quoi ça sert dans une architecture ?", timestamp: now, from: { channel: "them", speaker: 0 } },
    { id: "s2", role: "assistant", kind: "auto", text: "_Kafka et son rôle_\n**Kafka est un journal d'événements distribué, pour publier et traiter des flux en temps réel.**\nConcrètement, les producteurs écrivent dans des topics, découpés en partitions.\nPar exemple, je l'utiliserais pour découpler les paiements du reste du système.", timestamp: now },
    { id: "s3", role: "user", kind: "auto", text: "Et comment tu fais évoluer la base de données quand le trafic augmente ?", timestamp: now, from: { channel: "them", speaker: 1 } },
    { id: "s4", role: "assistant", kind: "auto", text: "_Faire évoluer la base de données_\n**Je procède par étapes : trouver le goulot, optimiser les requêtes, puis répliquer.**\nD'abord je mesure, avec les requêtes lentes et les index manquants.\nEnsuite j'ajoute des réplicas en lecture, et je partitionne par client si besoin.", timestamp: now }
  ] as const
  // A session in progress with the suggestions rail; "paused" shows it without starting audio capture.
  windows.setPanelExtra(SUGGESTIONS_EXTRA)
  windows.showPanel("answers")
  await sleep(1500)
  windows.send("chat", "session:state", { status: "paused", startedAt: now, notice: null, connected: true, audioSource: "both", audioDeviceId: "" })
  windows.send("chat", "suggestions:state", {
    topic: "Scaling the payments database",
    items: [
      { id: "q1", text: "What is database sharding and when is it needed?" },
      { id: "q2", text: "How does replication differ from sharding?" },
      { id: "q3", text: "How do you choose a shard key for a payments service?" },
      { id: "q4", text: "What is consumer lag in Kafka and how do you monitor it?" }
    ],
    updating: false
  })
  for (const m of sample) windows.send("chat", "chat:message", { ...m })
  await sleep(800)
  const save = async (name: string) => {
    for (const kind of ["main", "chat"] as WindowKind[]) {
      const win = windows.get(kind)
      if (!win) continue
      const img = await win.webContents.capturePage()
      fs.writeFileSync(`${dir}/${name}-${kind}.png`, img.toPNG())
      fs.writeFileSync(`${dir}/${name}-${kind}.json`, JSON.stringify(win.getBounds()))
    }
  }
  await save("answers")
  windows.showPanel("transcript")
  const said: [string, "you" | "them", number | null, boolean][] = [
    ["Merci d'être là ! Présente-toi en quelques mots.", "them", 0, true],
    ["Bonjour ! Je suis développeur fullstack depuis cinq ans, surtout Symfony et Flutter.", "you", null, true],
    ["C'est quoi Kafka, et à quoi ça sert dans une architecture ?", "them", 0, true],
    ["Et comment tu fais évoluer la base de données quand le trafic augmente ?", "them", 1, true],
    ["Et si la latence doublait du jour au lendemain", "them", null, false]
  ]
  await sleep(400)
  for (const [text, channel, speaker, isFinal] of said) {
    windows.send("chat", "session:transcript", { text, isFinal, speechFinal: isFinal, confidence: 1, speaker, channel })
    await sleep(60)
  }
  await sleep(600)
  await save("transcript")
  windows.showPanel("settings")
  await sleep(600)
  await save("settings")
}

/**
 * Hide everything with the toolbar's eye button, bring it back each way a user can (Ctrl+B, the tray's
 * "Show toolbar", launching the app again), then use the toolbar's chat button. After every round the
 * windows must be where they belong, on top, and both renderers must answer quickly.
 */
async function hideSmoke(windows: WindowManager): Promise<Record<string, unknown> & { ok: boolean }> {
  const main = () => windows.get("main")!
  const panel = () => windows.get("chat")
  const click = (title: string) =>
    main().webContents.executeJavaScript(`(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.title || "").startsWith(${JSON.stringify(title)})); if (b) b.click(); return Boolean(b) })()`) as Promise<boolean>
  const ping = async (kind: "main" | "chat") => {
    const win = kind === "main" ? main() : panel()
    if (!win) return -1
    const t0 = Date.now()
    await Promise.race([win.webContents.executeJavaScript("new Promise((r) => requestAnimationFrame(() => r(1)))"), sleep(3000)])
    return Date.now() - t0
  }
  // On screen: shown and inside a display (a hidden toolbar on Windows is parked off-screen, still shown).
  const onScreen = () => main().isVisible() && screen.getAllDisplays().some((d) => { const b = main().getBounds(); const a = d.bounds; return b.x >= a.x && b.y >= a.y && b.x < a.x + a.width && b.y < a.y + a.height })
  const snap = async (label: string) => ({
    label,
    main: windows.isVisible("main"),
    mainOnScreen: onScreen(),
    chat: panel()?.isVisible() ?? false,
    mainOnTop: main().isAlwaysOnTop(),
    chatOnTop: panel()?.isAlwaysOnTop() ?? null,
    mainMs: await ping("main"),
    chatMs: await ping("chat"),
    windows: BrowserWindow.getAllWindows().length,
    toggleState: windows.state()
  })
  const rounds: Record<string, unknown>[] = []
  const problems: string[] = []
  const reopen: [string, () => void][] = [
    ["Ctrl+B (toggle all)", () => windows.toggleAll()],
    ["tray: Show toolbar", () => windows.centerMain()],
    ["launch again (second instance)", () => windows.centerMain()],
    ["Ctrl+B again", () => windows.toggleAll()]
  ]
  windows.showPanel("answers")
  await sleep(1200)
  for (const [route, open] of reopen) {
    for (const withPanel of [true, false]) {
      if (withPanel && !windows.isVisible("chat")) windows.showPanel("answers")
      if (!withPanel && windows.isVisible("chat")) windows.hide("chat")
      await sleep(300)
      if (!(await click("Hide all windows"))) problems.push("eye button not found")
      await sleep(500)
      const hidden = await snap(`${route}, panel ${withPanel ? "open" : "closed"}: hidden`)
      if (hidden.main || hidden.chat || hidden.mainOnScreen) problems.push(`${hidden.label}: something still visible`)
      open()
      await sleep(700)
      const back = await snap(`${route}: back`)
      if (!back.main || !back.mainOnScreen) problems.push(`${route}: toolbar didn't come back`)
      if (back.chat !== withPanel) problems.push(`${route}: panel ${withPanel ? "didn't come back" : "came back uninvited"}`)
      // Then the chat button, twice: it must close and open the panel (or open and close it).
      const first = back.chat
      await click("Answers and chat")
      await sleep(500)
      const afterOne = await snap(`${route}: chat button once`)
      await click("Answers and chat")
      await sleep(500)
      const afterTwo = await snap(`${route}: chat button twice`)
      if (afterOne.chat === first) problems.push(`${route}: first chat click did nothing (panel ${first ? "stayed open" : "stayed closed"})`)
      if (afterTwo.chat !== first) problems.push(`${route}: second chat click did nothing`)
      for (const s of [back, afterOne, afterTwo]) {
        if (s.main && !s.mainOnTop) problems.push(`${s.label}: toolbar lost always-on-top`)
        if (s.chat && s.chatOnTop === false) problems.push(`${s.label}: panel lost always-on-top`)
        if (s.mainMs > 500 || s.chatMs > 500) problems.push(`${s.label}: slow renderer (${s.mainMs} / ${s.chatMs} ms)`)
      }
      rounds.push(hidden, back, afterOne, afterTwo)
    }
  }
  return { ok: problems.length === 0, problems, rounds: rounds.map((r) => JSON.stringify(r)) }
}

/**
 * Hardware input, as a person does it: the real cursor clicks the eye button, a real Ctrl+B keypress brings the
 * windows back, then the real cursor clicks the chat button. Each step starts from a known state, so one failure
 * doesn't cascade, and records which mouse events reached the toolbar page (a dead button shows a release without
 * a press). Clicks only land while our toolbar is on screen at that spot; the cursor goes back afterwards.
 * Meant for a machine nobody is using at the time (CI): it moves the real cursor.
 */
async function hardwareSmoke(windows: WindowManager): Promise<Record<string, unknown> & { ok: boolean }> {
  if (process.platform !== "win32") return { ok: true, skipped: "Windows only" }
  // Every action is printed as it happens: when a run hangs, the smoke runner's timeout shows how far it got.
  const started = Date.now()
  const trace = (message: string) => console.log(`[smoke] hardware +${((Date.now() - started) / 1000).toFixed(1)}s ${message}`)
  // No stdin (Windows PowerShell can wait for its end) and a deadline, so one stuck command can't stall the run.
  const ps = (script: string, what: string) =>
    new Promise<string>((resolve) => {
      const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
      let out = ""
      const timer = setTimeout(() => {
        trace(`${what}: PowerShell still running after 20 s, stopped`)
        p.kill()
      }, 20_000)
      p.stdout.on("data", (d) => (out += d))
      p.on("close", () => {
        clearTimeout(timer)
        resolve(out.trim())
      })
    })
  /** A script in a window's page, or null when the page doesn't answer within 5 s. */
  const page = <T>(win: BrowserWindow, script: string, what: string): Promise<T | null> =>
    Promise.race([
      win.webContents.executeJavaScript(script) as Promise<T>,
      sleep(5000).then(() => {
        trace(`${what}: the page did not answer within 5 s`)
        return null
      })
    ])
  const NATIVE = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class H { [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p); [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, int f, int e); public struct POINT { public int X; public int Y; } }';`
  const main = () => windows.get("main")!
  const where = async (title: string) => {
    if (!windows.isVisible("main")) return null
    const win = main()
    const b = win.getBounds()
    const scale = screen.getDisplayMatching(b).scaleFactor
    const r = await page<{ x: number; y: number } | null>(
      win,
      `(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.title || "").startsWith(${JSON.stringify(title)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
      `finding "${title}"`
    )
    return r ? { x: Math.round((b.x + r.x * UI_ZOOM) * scale), y: Math.round((b.y + r.y * UI_ZOOM) * scale) } : null
  }
  const events: string[] = []
  const click = async (title: string) => {
    const p = await where(title)
    if (!p) {
      events.push(`${title}: toolbar not on screen, not clicked`)
      trace(`${title}: toolbar not on screen, not clicked`)
      return false
    }
    trace(`click "${title}" at ${p.x},${p.y}, toolbar at ${JSON.stringify(main().getBounds())}`)
    await page(
      main(),
      `window.__ev = []; if (!window.__hooked) { window.__hooked = true; for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) addEventListener(t, () => window.__ev.push(t), true) }`,
      "hooking the toolbar's mouse events"
    )
    await ps(`${NATIVE} [H]::SetCursorPos(${p.x}, ${p.y}) | Out-Null; Start-Sleep -Milliseconds 150; [H]::mouse_event(2, 0, 0, 0, 0); Start-Sleep -Milliseconds 80; [H]::mouse_event(4, 0, 0, 0, 0)`, `click "${title}"`)
    await sleep(200)
    const got = `${title}: toolbar page got [${((await page<string[]>(main(), "window.__ev", "reading the toolbar's mouse events")) ?? ["no answer"]).join(", ")}]`
    events.push(got)
    trace(got)
    return true
  }
  const ctrlB = () => {
    trace("Ctrl+B")
    return ps(`${NATIVE} [H]::keybd_event(0x11, 0, 0, 0); Start-Sleep -Milliseconds 40; [H]::keybd_event(0x42, 0, 0, 0); Start-Sleep -Milliseconds 60; [H]::keybd_event(0x42, 0, 2, 0); [H]::keybd_event(0x11, 0, 2, 0)`, "Ctrl+B")
  }
  const saved = await ps(`${NATIVE} $p = New-Object H+POINT; [H]::GetCursorPos([ref]$p) | Out-Null; "$($p.X) $($p.Y)"`, "reading the cursor")
  trace(`cursor at ${saved}`)
  const steps: string[] = []
  const problems: string[] = []
  const check = (label: string, ok: boolean) => {
    steps.push(`${ok ? "ok  " : "FAIL"} ${label}`)
    trace(`${ok ? "ok  " : "FAIL"} ${label}`)
    if (!ok) problems.push(label)
  }
  /** Toolbar showing, panel closed, whatever happened before. */
  const reset = async () => {
    if (!windows.isVisible("main")) windows.showAll()
    if (windows.isVisible("chat")) windows.hide("chat")
    await sleep(600)
  }
  // HW_PLAN picks what happens before the chat button is clicked, to find what breaks the toolbar:
  //   click-key  the eye button (real click), then a real Ctrl+B: what users do (default)
  //   click-api  the eye button, then shown again by code      api-key   hidden by code, then a real Ctrl+B
  //   api-api    hidden and shown by code                      move-key  real Ctrl+Down, Ctrl+Up (moves, no hiding)
  //   shift-key  a real Shift press, nothing else
  //   drag       drag the panel's header with the real mouse: the toolbar and the panel move together
  const plan = process.env.HW_PLAN || "click-key"
  const realKey = (vk: number) => ps(`${NATIVE} [H]::keybd_event(${vk}, 0, 0, 0); Start-Sleep -Milliseconds 60; [H]::keybd_event(${vk}, 0, 2, 0)`, `key ${vk}`)
  const ctrlKey = (vk: number) => ps(`${NATIVE} [H]::keybd_event(0x11, 0, 0, 0); Start-Sleep -Milliseconds 40; [H]::keybd_event(${vk}, 0, 0, 0); Start-Sleep -Milliseconds 60; [H]::keybd_event(${vk}, 0, 2, 0); [H]::keybd_event(0x11, 0, 2, 0)`, `Ctrl+key ${vk}`)
  steps.push(`plan: ${plan}`)
  if (plan === "drag") {
    try {
      await sleep(800)
      for (let round = 1; round <= Number(process.env.HW_ROUNDS || 3); round++) {
        windows.showPanel("answers")
        await sleep(1200)
        const panel = windows.get("chat")
        if (!panel || !windows.isVisible("chat")) {
          check(`round ${round}: the panel is open`, false)
          continue
        }
        const pb = panel.getBounds()
        const scale = screen.getDisplayMatching(pb).scaleFactor
        // An empty spot in the header: the middle of its widest stretch with nothing clickable under it.
        const spot = (await panel.webContents.executeJavaScript(
          `(() => { const h = document.querySelector("header"); if (!h) return null; const r = h.getBoundingClientRect(); const y = r.y + r.height / 2; let best = null, start = null; for (let x = r.x + 2; x <= r.right - 2; x += 2) { const el = document.elementFromPoint(x, y); const free = Boolean(el) && h.contains(el) && !el.closest("button, select, input, a, label, nav"); if (free && start === null) start = x; if ((!free || x + 2 > r.right - 2) && start !== null) { const end = free ? x : x - 2; if (!best || end - start > best.end - best.start) best = { start, end }; start = null } } return best && best.end - best.start >= 24 ? { x: (best.start + best.end) / 2, y } : null })()`
        )) as { x: number; y: number } | null
        check(`round ${round}: an empty spot in the panel header`, Boolean(spot))
        if (!spot) continue
        const before = { main: main().getBounds(), panel: pb }
        const from = { x: Math.round((pb.x + spot.x * UI_ZOOM) * scale), y: Math.round((pb.y + spot.y * UI_ZOOM) * scale) }
        // Only as far as both windows can go before the panel meets the screen's edge and stops: CI screens are small.
        const area = screen.getDisplayMatching(pb).workArea
        const mb = before.main
        const sign = round % 2 ? 1 : -1
        const roomX = sign > 0 ? area.x + area.width - Math.max(mb.x + mb.width, pb.x + pb.width) : Math.min(mb.x, pb.x) - area.x
        const roomY = sign > 0 ? area.y + area.height - (pb.y + pb.height) : mb.y - area.y
        const by = {
          x: Math.round(sign * Math.max(0, Math.min(160, roomX - 10)) * scale),
          y: Math.round(sign * Math.max(0, Math.min(90, roomY - 10)) * scale)
        }
        const moves = Array.from({ length: 12 }, (_, i) => `[H]::SetCursorPos(${Math.round(from.x + (by.x * (i + 1)) / 12)}, ${Math.round(from.y + (by.y * (i + 1)) / 12)}) | Out-Null; Start-Sleep -Milliseconds 25;`).join(" ")
        await ps(`${NATIVE} [H]::SetCursorPos(${from.x}, ${from.y}) | Out-Null; Start-Sleep -Milliseconds 150; [H]::mouse_event(2, 0, 0, 0, 0); Start-Sleep -Milliseconds 80; ${moves} Start-Sleep -Milliseconds 120; [H]::mouse_event(4, 0, 0, 0, 0)`, `drag round ${round}`)
        await sleep(700)
        const after = { main: main().getBounds(), panel: panel.getBounds() }
        const moved = { x: after.main.x - before.main.x, y: after.main.y - before.main.y }
        const want = { x: by.x / scale, y: by.y / scale }
        steps.push(`round ${round}: dragged ${by.x},${by.y} px; toolbar moved ${moved.x},${moved.y} DIP; panel moved ${after.panel.x - before.panel.x},${after.panel.y - before.panel.y}`)
        check(`round ${round}: the toolbar follows the drag`, Math.abs(moved.x - want.x) <= 8 && Math.abs(moved.y - want.y) <= 8)
        check(`round ${round}: the panel stays attached`, Math.abs(after.panel.x - before.panel.x - moved.x) <= 2 && Math.abs(after.panel.y - before.panel.y - moved.y) <= 2)
        // The toolbar still answers real clicks afterwards.
        await click("Answers and chat")
        await sleep(1000)
        check(`round ${round}: then the chat button still closes the panel`, !windows.isVisible("chat"))
      }
    } finally {
      const [x, y] = saved.split(" ").map(Number)
      if (Number.isFinite(x) && Number.isFinite(y)) await ps(`${NATIVE} [H]::SetCursorPos(${x}, ${y}) | Out-Null`, "putting the cursor back")
    }
    return { ok: problems.length === 0, steps, events }
  }
  try {
    await sleep(800)
    if (process.env.HW_CONTROL !== "0") {
      // Control: real clicks on the chat button before anything else happened.
      await click("Answers and chat")
      await sleep(1000)
      check("control: the chat button opens the panel", windows.isVisible("chat"))
      await click("Answers and chat")
      await sleep(1000)
      check("control: the chat button closes the panel", !windows.isVisible("chat"))
    }
    for (let round = 1; round <= Number(process.env.HW_ROUNDS || 3); round++) {
      await reset()
      if (plan === "move-key") {
        await ctrlKey(0x28)
        await sleep(400)
        await ctrlKey(0x26)
        await sleep(900)
      } else if (plan === "shift-key") {
        await realKey(0x10)
        await sleep(900)
      } else {
        if (plan.startsWith("click")) await click("Hide all windows")
        else windows.hideAll()
        await sleep(800)
        const hidden = !windows.isVisible("main")
        check(`round ${round}: everything hidden`, hidden)
        if (!hidden) windows.hideAll()
        await sleep(300)
        if (plan.endsWith("key")) await ctrlB()
        else windows.toggleAll()
        await sleep(900)
        const back = windows.isVisible("main")
        check(`round ${round}: the toolbar is back`, back)
        if (!back) windows.showAll()
        await sleep(300)
      }
      if (windows.isVisible("chat")) windows.hide("chat")
      await sleep(400)
      await click("Answers and chat")
      await sleep(1000)
      check(`round ${round}: then the chat button opens the panel`, windows.isVisible("chat"))
      if (windows.isVisible("chat")) {
        await click("Answers and chat")
        await sleep(1000)
        check(`round ${round}: and closes it again`, !windows.isVisible("chat"))
      }
    }
  } finally {
    const [x, y] = saved.split(" ").map(Number)
    if (Number.isFinite(x) && Number.isFinite(y)) await ps(`${NATIVE} [H]::SetCursorPos(${x}, ${y}) | Out-Null`, "putting the cursor back")
  }
  return { ok: problems.length === 0, steps, events }
}

/**
 * The API key flow in the real panel, against a fake OpenAI-compatible server on localhost: the tray's
 * "API key…" opens the form, it fills, Save checks the endpoint and switches the app over, and a
 * chat message is answered by that endpoint with the user's key. PNGs of each step go to TAI_SMOKE_SHOTS.
 */
async function ownKeySmoke(windows: WindowManager, chat: ChatService, settings: SettingsStore): Promise<Record<string, unknown> & { ok: boolean }> {
  const seen: { path: string; auth?: string; model?: unknown }[] = []
  const server = http.createServer((req, res) => {
    let raw = ""
    req.on("data", (c) => (raw += c))
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      seen.push({ path: req.url ?? "", auth: req.headers.authorization, model: body.model })
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" })
        return res.end(JSON.stringify({ data: [{ id: "smoke-model" }, { id: "smoke-model-mini" }] }))
      }
      const text = "**Kafka is a distributed log for streaming events.**\n- Topics split into partitions\n- Consumers read at their own pace"
      if (body.stream) {
        const chunk = (choices: object[], extra: object = {}) =>
          `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 0, model: body.model, choices, ...extra })}\n\n`
        res.writeHead(200, { "Content-Type": "text/event-stream" })
        return res.end(chunk([{ index: 0, delta: { content: text }, finish_reason: null }]) + chunk([], { usage: { total_tokens: 9 } }) + "data: [DONE]\n\n")
      }
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ id: "1", object: "chat.completion", created: 0, model: body.model, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { total_tokens: 9 } }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  const dir = process.env.TAI_SMOKE_SHOTS
  const shot = async (name: string) => {
    const win = windows.get("chat")
    if (dir && win) fs.writeFileSync(`${dir}/ownkey-${name}.png`, (await win.webContents.capturePage()).toPNG())
  }
  const panel = windows.get("chat")
  const run = (js: string) => panel!.webContents.executeJavaScript(js) as Promise<unknown>
  const steps: Record<string, boolean> = {}
  try {
    settings.update({ ownKey: null })
    windows.showPanel("answers")
    await sleep(1000)
    await shot("1-no-key")
    // The form itself opens from the tray (or the bar's button), not inline.
    const offeredOnBar = (await run(`[...document.querySelectorAll("button")].some((x) => x.textContent.includes("OpenRouter"))`)) === true
    openOwnKeyForm(windows)
    await sleep(600)
    steps.offered = !offeredOnBar && (await run(`Boolean(document.getElementById("own-url"))`)) === true
    const fill = (id: string, value: string) =>
      run(`(() => { const el = document.getElementById(${JSON.stringify(id)}); if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new FocusEvent("blur")); el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); return true })()`)
    steps.filled = (await fill("own-url", base)) === true && (await fill("own-key", "sk-smoke-123")) === true && (await fill("own-model", "smoke-model")) === true
    await sleep(800)
    steps.listedModels = (await run(`document.querySelectorAll("#own-models option").length`)) === 2
    await shot("2-form")
    await run(`document.querySelector("form button[type=submit]").click()`)
    for (let i = 0; i < 20 && !settings.get().ownKey; i++) await sleep(250)
    const saved = settings.get().ownKey
    steps.saved = Boolean(saved && saved.model === "smoke-model" && saved.baseUrl === base && saved.key && saved.key !== "sk-smoke-123")
    steps.checked = seen.some((s) => s.path === "/v1/chat/completions" && s.auth === "Bearer sk-smoke-123")
    await sleep(1200)
    steps.bar = (await run(`document.body.innerText.includes("smoke-model")`)) === true
    await shot("3-in-use")
    const before = seen.length
    const reply = new Promise<string>((resolve) => {
      const onMessage = (m: { role: string; kind?: string; text: string }) => {
        if (m.role === "assistant") {
          chat.off("message", onMessage)
          resolve(m.kind === "error" ? `error: ${m.text}` : m.text)
        }
      }
      chat.on("message", onMessage)
    })
    await chat.send("What is Kafka?")
    const text = await Promise.race([reply, sleep(20000).then(() => "timeout")])
    const answered = seen.slice(before).find((s) => s.path === "/v1/chat/completions")
    steps.answered = text.startsWith("**Kafka") && answered?.auth === "Bearer sk-smoke-123" && answered.model === "smoke-model"
    await sleep(600)
    await shot("4-answer")
    if (dir) await ollamaShot(run, settings, windows, shot)
    return { ok: Object.values(steps).every(Boolean) && Object.keys(steps).length === 7, steps, requests: seen.map((s) => s.path) }
  } catch (err) {
    return { ok: false, steps, error: (err as Error).message }
  } finally {
    settings.update({ ownKey: null })
    server.close()
  }
}

/**
 * For screenshots: the form as an Ollama user fills it, with the model list coming from a
 * stand-in on Ollama's own port (skipped when something already listens there). Not part of the check.
 */
async function ollamaShot(run: (js: string) => Promise<unknown>, settings: SettingsStore, windows: WindowManager, shot: (name: string) => Promise<void>): Promise<void> {
  const ollama = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(req.url === "/v1/models" ? JSON.stringify({ data: ["gpt-oss:20b", "llama3.2", "qwen3:8b"].map((id) => ({ id })) }) : "{}")
  })
  const listening = await new Promise<boolean>((resolve) => {
    ollama.once("error", () => resolve(false))
    ollama.listen(11434, "127.0.0.1", () => resolve(true))
  })
  if (!listening) return
  try {
    settings.update({ ownKey: null })
    windows.send("chat", "chat:cleared", undefined)
    await sleep(500)
    openOwnKeyForm(windows)
    await sleep(600)
    await run(`[...document.querySelectorAll("form button")].find((b) => b.textContent === "Ollama")?.click()`)
    await sleep(800)
    await run(`(() => { const el = document.getElementById("own-model");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "llama3.2");
      el.dispatchEvent(new Event("input", { bubbles: true })) })()`)
    await sleep(400)
    await shot("5-ollama")
  } finally {
    ollama.close()
  }
}

/**
 * Frames for a demo: the panel during an interview, an answer streaming in after each question.
 * Writes demo-NNN.png (panel) + demo-main.png (toolbar) with their bounds into TAI_SMOKE_SHOTS, plus
 * frames.json with each frame's duration; scripts outside the app turn them into an animation.
 */
async function demoFrames(windows: WindowManager, dir: string): Promise<void> {
  const now = Date.now()
  const frames: { file: string; ms: number }[] = []
  const panel = () => windows.get("chat")!
  const grab = async (ms: number) => {
    const file = `demo-${String(frames.length).padStart(3, "0")}.png`
    fs.writeFileSync(`${dir}/${file}`, (await panel().webContents.capturePage()).toPNG())
    frames.push({ file, ms })
  }
  windows.setPanelExtra(SUGGESTIONS_EXTRA)
  windows.showPanel("answers")
  await sleep(1500)
  windows.send("chat", "chat:cleared", undefined)
  windows.send("chat", "session:state", { status: "paused", startedAt: now, notice: null, connected: true, audioSource: "both", audioDeviceId: "" })
  // The toolbar shows a call in progress; only the panel captures audio, and it stays paused.
  windows.send("main", "session:state", { status: "recording", startedAt: now - 754_000, notice: null, connected: true, audioSource: "both", audioDeviceId: "" })
  const scenes = [
    {
      topic: "Scaling the payments database",
      suggestions: ["How do you choose a shard key?", "Replication vs sharding: what's the difference?", "What would you do if latency doubled overnight?"],
      question: "How would you scale the database as traffic grows?",
      answer: "**I'd scale it in stages: find the bottleneck, fix queries and indexes, then add read replicas and shard by key.**\n- Profile the load first\n- Indexes and query plans\n- Read replicas for reads\n- Shard by merchant ID"
    },
    {
      topic: "Scaling the payments database",
      suggestions: ["How do you keep shards balanced?", "How would you migrate without downtime?", "What metrics would you alert on?"],
      question: "And what would you do first if latency doubled overnight?",
      answer: "**First I'd check what changed: deploys, traffic and slow queries, then roll back if a release lines up.**\n- Compare p95 before and after\n- Slow-query log and lock waits\n- Roll back, then dig in"
    }
  ]
  await grab(700)
  for (const [i, scene] of scenes.entries()) {
    windows.send("chat", "suggestions:state", { topic: scene.topic, items: scene.suggestions.map((text, n) => ({ id: `q${i}${n}`, text })), updating: false })
    windows.send("chat", "chat:message", { id: `u${i}`, role: "user", kind: "auto", text: scene.question, timestamp: now })
    windows.send("chat", "chat:busy", true)
    await sleep(250)
    await grab(500)
    const id = `a${i}`
    const words = scene.answer.split(/(?<= )/)
    for (let w = 0; w < words.length; w += 2) {
      windows.send("chat", "chat:chunk", { id, text: words.slice(w, w + 2).join("") })
      await sleep(60)
      await grab(70)
    }
    windows.send("chat", "chat:message", { id, role: "assistant", kind: "auto", text: scene.answer, timestamp: now })
    windows.send("chat", "chat:busy", false)
    await sleep(250)
    await grab(i === scenes.length - 1 ? 3200 : 2400)
  }
  const main = windows.get("main")
  if (main) fs.writeFileSync(`${dir}/demo-main.png`, (await main.webContents.capturePage()).toPNG())
  fs.writeFileSync(`${dir}/frames.json`, JSON.stringify({ frames, chat: panel().getBounds(), main: main?.getBounds() }, null, 1))
}

/** Real model round-trips through ChatService.autoAnswer (the configured API key, current default prompt). */
async function answersSmoke(chat: ChatService, settings: SettingsStore): Promise<Record<string, unknown> & { ok: boolean }> {
  const cases: { lang: "en" | "ru"; text: string; expect: "answer" | "skip" }[] = [
    { lang: "en", text: "What is Kafka?", expect: "answer" },
    { lang: "en", text: "So how would you design a rate limiter for a public API", expect: "answer" },
    { lang: "en", text: "Tell me about a time you disagreed with your manager.", expect: "answer" },
    { lang: "en", text: "Thanks, that makes sense, let's move on to the next part.", expect: "skip" },
    { lang: "ru", text: "Что такое Kafka?", expect: "answer" },
    { lang: "ru", text: "Расскажите, как бы вы масштабировали базу данных.", expect: "answer" },
    { lang: "ru", text: "Хорошо, понятно, спасибо.", expect: "skip" }
  ]
  const original = settings.get()
  const results: Record<string, unknown>[] = []
  for (const c of cases) {
    settings.update({ autoAnswer: "questions", outputLanguage: c.lang, audioLanguage: c.lang })
    chat.clear()
    let answer: string | null = null
    const onAnswer = (m: { text: string }) => { answer = m.text }
    chat.on("auto-answer", onAnswer)
    const started = Date.now()
    await chat.autoAnswer({ text: c.text, speaker: null, timestamp: Date.now() })
    chat.off("auto-answer", onAnswer)
    const got = answer === null ? "skip" : "answer"
    results.push({ heard: c.text, expect: c.expect, got, ok: got === c.expect, ms: Date.now() - started, answer })
  }
  settings.update({ autoAnswer: original.autoAnswer, outputLanguage: original.outputLanguage, audioLanguage: original.audioLanguage })
  return { ok: results.every((r) => r.ok), results }
}

/** Read a 16 kHz mono WAV (16-bit PCM or 32-bit float) as signed 16-bit samples. */
function readWav16k(file: string): Int16Array {
  const buf = fs.readFileSync(file)
  let off = 12
  let format = 1
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === "fmt ") format = buf.readUInt16LE(off + 8)
    if (id === "data") {
      const data = buf.subarray(off + 8, off + 8 + size)
      if (format === 3) {
        const f = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + (data.length & ~3)))
        return Int16Array.from(f, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))))
      }
      return new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + (data.length & ~1)))
    }
    off += 8 + size + (size % 2)
  }
  throw new Error("no audio data in " + file)
}

/**
 * Switching the meeting language mid-session, with the real on-device engine. English plays, the language changes
 * to Russian in the settings, Russian plays. A control session plays the Russian without the switch. Both are
 * sessions of their own (not the panel's), so no microphone or system audio is captured.
 */
async function switchSmoke(model: AsrModel): Promise<Record<string, unknown> & { ok: boolean }> {
  const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "transcript-ai-switch-"))
  const run = async (switchLanguage: boolean) => {
    const settings = new SettingsStore(path.join(dir, `${switchLanguage ? "switch" : "control"}.json`))
    settings.update({ audioLanguage: "en" })
    const session = new RecordingSession({
      settings,
      meetings: new MeetingStore(path.join(dir, "meetings.json")),
      reports: { generate: async () => null } as unknown as ReportGenerator,
      asrModel: model
    })
    settings.onChange(() => session.syncEngine())
    const heard: Record<"before" | "after", string[]> = { before: [], after: [] }
    let phase: "before" | "after" = "before"
    session.on("transcript", (e: { text: string; isFinal: boolean }) => {
      if (e.isFinal) heard[phase].push(e.text)
    })
    await session.start()
    await playWav(session, process.env.TAI_SMOKE_WAV ?? "")
    phase = "after"
    let reopenMs: number | null = null
    if (switchLanguage) {
      const switchedAt = Date.now()
      const reopened = new Promise<boolean>((resolve) => {
        const onState = (s: SessionState) => {
          if (!s.connected) return
          session.off("state", onState)
          resolve(true)
        }
        session.on("state", onState)
      })
      settings.update({ audioLanguage: "ru" })
      if (await Promise.race([reopened, sleep(60000).then(() => false)])) reopenMs = Date.now() - switchedAt
    }
    await playWav(session, process.env.TAI_SMOKE_WAV2 ?? "")
    const meeting = await session.finish()
    return { before: heard.before.join(" "), after: heard.after.join(" "), reopenMs, meetingLanguage: meeting?.language ?? null }
  }
  try {
    const switched = await run(true)
    const control = await run(false)
    const cyrillic = (s: string) => /[а-яё]/i.test(s)
    return {
      ok: /[a-z]/i.test(switched.before) && !cyrillic(switched.before) && cyrillic(switched.after) && switched.reopenMs !== null && switched.meetingLanguage === "ru",
      switched,
      control
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Play a recording into a session at real-time pace on the system-audio side, then 2.5 s of silence. */
async function playWav(session: RecordingSession, wav: string): Promise<void> {
  const pcm = readWav16k(wav)
  const frames = pcm.length + 40000
  const stereo = new Int16Array(frames * 2)
  for (let i = 0; i < pcm.length; i++) stereo[2 * i + 1] = pcm[i]
  for (let f = 0; f < frames; f += 1600) {
    session.sendAudio(stereo.slice(2 * f, 2 * Math.min(frames, f + 1600)).buffer)
    await sleep(100)
  }
}

/** Feed a recording through the speech worker at real-time pace (100 ms chunks), plus 1.5 s of silence. */
async function asrSmoke(model: AsrModel, wav: string, language: string): Promise<Record<string, unknown> & { ok: boolean }> {
  const started = Date.now()
  // The speaker model sits next to the speech model; it is fetched first when missing.
  const diarModel = process.env.TAI_SMOKE_DIAR ? new AsrModel(path.dirname(model.path), DIARIZATION_MODEL) : undefined
  if (diarModel) await diarModel.ensure()
  const socket = new LocalAsrSocket({ language, model, diarModel })
  const finals: { text: string; speechFinal: boolean; channel: unknown; speaker: number | null; atMs: number }[] = []
  let partials = 0
  const workerErrors: string[] = []
  socket.on("error", (e: Error) => workerErrors.push(e.message))
  let firstPartialMs: number | null = null
  socket.on("transcript", (e: { text: string; isFinal: boolean; speechFinal: boolean; channel?: unknown; speaker: number | null }) => {
    if (e.isFinal) finals.push({ text: e.text, speechFinal: e.speechFinal, channel: e.channel, speaker: e.speaker, atMs: Date.now() - started })
    else {
      partials++
      if (firstPartialMs === null) firstPartialMs = Date.now() - started
    }
  })
  try {
    await socket.connect()
    const readyMs = Date.now() - started
    const pcm = readWav16k(wav)
    // Stereo like the capture: the recording plays on the system-audio side ("them"), the mic is silent.
    const side = process.env.TAI_SMOKE_SIDE === "you" ? 0 : 1
    const frames = pcm.length + 24000
    const stereo = new Int16Array(frames * 2)
    for (let i = 0; i < pcm.length; i++) stereo[2 * i + side] = pcm[i]
    const feedStart = Date.now()
    for (let f = 0; f < frames; f += 1600) {
      socket.sendAudio(stereo.slice(2 * f, 2 * Math.min(frames, f + 1600)).buffer)
      await sleep(100)
    }
    await sleep(1500)
    socket.close()
    await sleep(800)
    const speakers = new Set(finals.map((f) => f.speaker).filter((s) => s !== null)).size
    const wanted = diarModel ? Number(process.env.TAI_SMOKE_SPEAKERS || 2) : 0
    return {
      ok: finals.length > 0 && speakers >= wanted,
      speakers,
      readyMs,
      audioSeconds: +(pcm.length / 16000).toFixed(1),
      firstPartialMs: firstPartialMs === null ? null : firstPartialMs - (feedStart - started),
      partials,
      finals,
      workerErrors
    }
  } catch (err) {
    socket.close()
    return { ok: false, error: (err as Error).message }
  }
}

/**
 * A CV becomes the profile, the file dialog aside: a sample CV printed to PDF by Chromium, as most CVs are made, goes
 * through the import. Before, the toolbar offers to add a CV; after, it doesn't, and the profile holds the CV's facts
 * (rewritten by the AI when an API key is set). PNGs of the toolbar and the panel go to TAI_SMOKE_SHOTS.
 */
async function profileSmoke(windows: WindowManager, profile: ProfileService, settings: SettingsStore): Promise<Record<string, unknown> & { ok: boolean }> {
  const steps: Record<string, unknown> = {}
  const dir = process.env.TAI_SMOKE_SHOTS
  const shot = async (name: string, kind: WindowKind) => {
    const win = windows.get(kind)
    if (dir && win) fs.writeFileSync(path.join(dir, `${name}-${kind}.png`), (await win.webContents.capturePage()).toPNG())
  }
  const cvButton = () =>
    windows.get("main")!.webContents.executeJavaScript(`[...document.querySelectorAll("button")].some((b) => (b.title || "").startsWith(${JSON.stringify(t("Add your CV"))}))`) as Promise<boolean>
  try {
    profile.clear()
    windows.showPanel("answers")
    await sleep(1500)
    steps.buttonBefore = await cvButton()
    await shot("profile-empty", "main")
    await shot("profile-empty", "chat")
    const file = path.join(app.getPath("temp"), "transcript-ai-smoke-cv.pdf")
    fs.writeFileSync(file, await samplePdf())
    const started = Date.now()
    const state = await profile.importCv(file)
    steps.state = state
    steps.ms = Date.now() - started
    const notes = profileOf(settings.get())
    steps.profile = notes.slice(0, 200)
    await sleep(1000)
    steps.buttonAfter = await cvButton()
    await shot("profile-done", "main")
    await shot("profile-done", "chat")
    windows.showPanel("settings")
    await sleep(800)
    await shot("profile-settings", "chat")
    const ok = steps.buttonBefore === true && state.status === "done" && /Jane Doe/.test(notes) && /Acme/.test(notes) && steps.buttonAfter === false
    return { ok, steps }
  } catch (err) {
    return { ok: false, steps, error: (err as Error).message }
  }
}

/** A one-page CV as a PDF, printed by Chromium. */
async function samplePdf(): Promise<Buffer> {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
  try {
    const html = `<!doctype html><meta charset="utf-8"><body style="font-family: Helvetica, Arial, sans-serif; margin: 40px">
      <h1>Jane Doe</h1><p>Senior Flutter developer, 6 years, Lyon. jane.doe@example.com</p>
      <h2>Experience</h2>
      <p><b>Acme Payments</b> (2020-2026), lead mobile developer: rebuilt the payments app in Flutter for 2 million users, cut crashes by 70%.</p>
      <p><b>Globex</b> (2018-2020), Android developer: Kotlin, Firebase, continuous delivery with GitHub Actions.</p>
      <h2>Skills</h2><p>Dart, Flutter, Kotlin, Swift, Firebase, PostgreSQL, Docker</p>
      <h2>Education</h2><p>Master's degree in computer science, Lyon 1 University, 2018</p></body>`
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    return await win.webContents.printToPDF({})
  } finally {
    win.destroy()
  }
}

/** Windows text-to-speech through the default speakers; resolves false where unavailable. */
function speakOnWindows(text: string): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(false)
  return new Promise((resolve) => {
    const script = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Volume = 100; $s.Speak('${text.replace(/'/g, "''")}')`
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", windowsHide: true })
    child.on("error", () => resolve(false))
    child.on("exit", (code) => resolve(code === 0))
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

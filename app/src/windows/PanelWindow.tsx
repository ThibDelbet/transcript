import { useEffect, useRef, useState } from "react"
import {
  ArrowUp,
  AudioLines,
  Check,
  CircleHelp,
  Copy,
  Eraser,
  FileUser,
  FolderOpen,
  KeyRound,
  ListChecks,
  LoaderCircle,
  MessageSquareQuote,
  MessageSquareReply,
  MessagesSquare,
  Mic,
  PanelLeft,
  RefreshCw,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  TriangleAlert,
  UserRoundPen,
  Volume2,
  X
} from "lucide-react"
import {
  ANSWER_LENGTHS,
  AUDIO_SOURCE_LABELS,
  AUTO_ANSWER_LABELS,
  LANGUAGES,
  OWN_KEY_PRESETS,
  QUICK_ACTIONS,
  profileHeadline,
  profileOf,
  suggestionsVisible,
  type AnswerLength,
  type AudioSource,
  type AutoAnswerMode,
  type ChatChunk,
  type ChatMessage,
  type LanguageCode,
  type OwnKeyView,
  type PanelTab,
  type ProfileState,
  type QuickActionId,
  type SettingsView,
  type SuggestionsState,
  type Utterance
} from "@shared/types"
import { t } from "@shared/i18n"
import { api, shortcutLabel } from "@/lib/api"
import { useAudioCapture, useLiveTranscript, type Interim, type TranscriptLine } from "@/lib/capture"
import { useEvent, useProfileState, useSessionState, useSettings, useSuggestions } from "@/lib/hooks"
import { listAudioInputs, type AudioInputDevice, type AudioLevels } from "@/lib/audio"
import { speakerTone, type SpeakerTone } from "@/lib/speakers"
import { cn, copyText } from "@/lib/utils"
import { markdownToPlain } from "@/lib/plain-text"
import { Button } from "@/components/ui/button"
import { Select, Toggle } from "@/components/ui/fields"
import { Markdown } from "@/components/Markdown"
import { BrandMark } from "@/components/brand"

/**
 * The panel attached under the toolbar: answers, the live transcript and settings as tabs, with
 * suggested questions on the left while listening. It also owns audio capture, which keeps
 * running on every tab and while hidden.
 */
export function PanelWindow() {
  const session = useSessionState()
  const [settings, update] = useSettings()
  const [tab, setTab] = useState<PanelTab>("answers")
  const capture = useAudioCapture(session)
  const transcript = useLiveTranscript(session)
  const suggestions = useSuggestions()

  useEffect(() => {
    void api.invoke("windows:state").then((s) => setTab(s.panelTab))
  }, [])
  useEvent("panel:tab", setTab)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void api.invoke("windows:hide", "chat")
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const choose = (next: PanelTab) => {
    setTab(next)
    void api.invoke("panel:set-tab", next)
  }
  const handsFree = settings ? settings.autoAnswer !== "off" : false
  const rail = suggestionsVisible(settings, session.status)
  const dragToolbar = useDragToolbar()

  return (
    <div className="flex h-screen w-full flex-col p-1">
      <div className="glass flex h-full w-full flex-col overflow-hidden">
        <header {...dragToolbar} className="flex h-10 shrink-0 cursor-grab select-none items-center gap-1 border-b border-cyan-100/[0.08] pl-3 pr-1.5">
          <BrandMark className="mr-1 h-4 w-4 shrink-0" />
          <nav className="no-drag flex h-full items-stretch">
            <TabButton active={tab === "answers"} onClick={() => choose("answers")} icon={<MessagesSquare className="h-3.5 w-3.5" />}>
              {t("Answers")}
            </TabButton>
            <TabButton active={tab === "transcript"} onClick={() => choose("transcript")} icon={<AudioLines className="h-3.5 w-3.5" />}>
              {t("Transcript")}
              {session.status === "recording" && <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />}
            </TabButton>
            <TabButton active={tab === "settings"} onClick={() => choose("settings")} icon={<SlidersHorizontal className="h-3.5 w-3.5" />}>
              {t("Settings")}
            </TabButton>
          </nav>
          <div className="no-drag ml-auto flex items-center gap-1">
            {session.status !== "idle" && settings && (
              <Button
                variant={rail ? "secondary" : "ghost"}
                size="icon-sm"
                className="h-7 w-7 rounded-full"
                onClick={() => void update({ suggestions: !settings.suggestions })}
                title={rail ? t("Hide suggested questions") : t("Show suggested questions")}
              >
                <PanelLeft className="h-3.5 w-3.5" />
              </Button>
            )}
            {tab === "answers" ? (
              <label
                className="flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-semibold text-slate-300 transition-colors hover:bg-white/[0.05]"
                title={handsFree ? t("Questions heard in the meeting are answered automatically. Click to turn off.") : t("Click to answer questions from the meeting automatically.")}
              >
                {t("Auto-answer")}
                <Toggle size="sm" checked={handsFree} onChange={(on) => void update({ autoAnswer: on ? "questions" : "off" })} label={t("Auto-answer")} />
              </label>
            ) : tab === "transcript" ? (
              <Levels levels={capture.levels} />
            ) : null}
            <Button variant="ghost" size="icon-sm" className="h-7 w-7 rounded-full" onClick={() => api.invoke("windows:hide", "chat")} title={t("Close (Esc)")}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </header>
        {settings && settings.shortcutConflicts.length > 0 && (
          <div className="flex items-center gap-2 border-b border-amber-300/20 bg-amber-400/10 px-3 py-1 text-[11px] text-amber-200">
            <span className="min-w-0 flex-1 truncate" title={t("Shortcuts are set in settings.json, next to the log folder.")}>
              {t("Another app already uses {keys}. Change the shortcuts in settings.json.", { keys: settings.shortcutConflicts.map((a) => shortcutLabel(settings.shortcuts[a])).join(", ") })}
            </span>
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          {rail && <Suggestions state={suggestions} onOff={() => void update({ suggestions: false })} />}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Both tabs stay mounted: a reply keeps streaming and scroll positions survive tab switches. */}
            <div className={cn("min-h-0 flex-1 flex-col", tab === "answers" ? "flex" : "hidden")}>
              <Answers listening={session.status !== "idle"} handsFree={handsFree} onShowProfile={() => choose("settings")} />
            </div>
            <div className={cn("min-h-0 flex-1 flex-col", tab === "transcript" ? "flex" : "hidden")}>
              <Transcript
                status={session.status}
                connected={session.connected}
                source={session.audioSource}
                notice={capture.error ?? session.notice ?? capture.warnings[0] ?? null}
                lines={transcript.lines}
                interim={transcript.interim}
                onSource={(s) => void update({ audioSource: s })}
                deviceId={settings?.audioDeviceId ?? ""}
                onDevice={(id) => void update({ audioDeviceId: id })}
                suggestions={settings?.suggestions ?? false}
                onSuggestions={(on) => void update({ suggestions: on })}
              />
            </div>
            {tab === "settings" && settings && <SettingsTab settings={settings} update={update} />}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * The panel hangs under the toolbar and can't be moved on its own: dragging the header's empty space moves the
 * toolbar, and the panel follows. The main process follows the cursor; this only says when, once per frame.
 */
function useDragToolbar() {
  const drag = useRef<{ frame: number } | null>(null)
  const end = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    cancelAnimationFrame(d.frame)
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    void api.invoke("windows:drag", { phase: "move" }).then(() => api.invoke("windows:drag", { phase: "end" }))
  }
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest("button, select, input, a, label")) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { frame: 0 }
      void api.invoke("windows:drag", { phase: "start" })
    },
    onPointerMove: () => {
      const d = drag.current
      if (!d || d.frame) return
      d.frame = requestAnimationFrame(() => {
        d.frame = 0
        if (drag.current === d) void api.invoke("windows:drag", { phase: "move" })
      })
    },
    onPointerUp: end,
    onPointerCancel: end
  }
}

/** A tab of the panel: its icon and name, underlined in the brand colours when it is the one showing. */
function TabButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("relative flex items-center gap-1.5 px-2.5 text-[12.5px] font-semibold transition-colors", active ? "text-white" : "text-slate-400 hover:text-slate-200")}
    >
      <span className={active ? "text-cyan-300" : "text-slate-500"}>{icon}</span>
      {children}
      {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-cyan-300 to-sky-400" />}
    </button>
  )
}

const ACTION_ICONS: Record<QuickActionId, React.ReactNode> = {
  say: <MessageSquareQuote className="h-3 w-3" />,
  ask: <CircleHelp className="h-3 w-3" />,
  recap: <ListChecks className="h-3 w-3" />
}

/** Questions drawn from the conversation, then fixed quick actions; a click answers in the Answers tab. */
function Suggestions({ state, onOff }: { state: SuggestionsState; onOff: () => void }) {
  const [busy, setBusy] = useState(false)
  useEvent("chat:busy", setBusy)
  const use = (id: string) => void api.invoke("suggestions:use", id).catch(() => {})

  return (
    <aside className="flex w-[200px] shrink-0 flex-col border-r border-cyan-100/[0.08] bg-ink-950/30">
      <div className="flex h-8 shrink-0 items-center gap-1 pl-2.5 pr-1">
        <Sparkles className="h-3 w-3 text-spark/80" />
        <span className="flex-1 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">{t("Suggested")}</span>
        <span className="flex items-center px-1" title={t("Turn off suggested questions: nothing is sent to the AI for them.")}>
          <Toggle size="sm" checked onChange={onOff} label={t("Suggested questions")} />
        </span>
        <button
          type="button"
          onClick={() => void api.invoke("suggestions:refresh").catch(() => {})}
          disabled={state.updating}
          title={t("Refresh from the conversation")}
          className="rounded-full p-1 text-slate-500 transition-colors hover:bg-white/10 hover:text-slate-200 disabled:hover:bg-transparent"
        >
          <RefreshCw className={cn("h-3 w-3", state.updating && "animate-spin")} />
        </button>
      </div>
      {state.topic && (
        <p className="truncate px-2.5 pb-1 text-[11px] font-medium text-cyan-200/60" title={state.topic}>
          {state.topic}
        </p>
      )}
      <div className="scroll min-h-0 flex-1 space-y-0.5 px-1 pb-1">
        {state.items.length === 0 ? (
          <p className="px-1.5 py-1 text-[11px] leading-snug text-slate-500">
            {state.updating ? t("Reading the conversation…") : t("Questions show up here as the conversation goes.")}
          </p>
        ) : (
          state.items.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={busy}
              onClick={() => use(s.id)}
              title={s.text}
              className="line-clamp-3 w-full animate-fade-in rounded-lg px-1.5 py-1 text-left text-[12px] leading-snug text-slate-200 transition-colors hover:bg-cyan-300/10 hover:text-white disabled:opacity-45"
            >
              {s.text}
            </button>
          ))
        )}
      </div>
      <div className="space-y-px border-t border-cyan-100/[0.08] p-1">
        {QUICK_ACTIONS.map((a) => (
          <button
            key={a.id}
            type="button"
            disabled={busy}
            onClick={() => use(a.id)}
            className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[11.5px] text-slate-300 transition-colors hover:bg-cyan-300/10 hover:text-white disabled:opacity-45"
          >
            <span className="text-cyan-300/60">{ACTION_ICONS[a.id]}</span>
            {t(a.label)}
          </button>
        ))}
      </div>
    </aside>
  )
}

/**
 * Every answer as a card: who asked (with their colour), what they asked, then the answer to read out loud.
 * A reply still streaming fills the card of its question. Below: what was heard last, the API key line, and
 * the box to ask something yourself.
 */
function Answers({ listening, handsFree, onShowProfile }: { listening: boolean; handsFree: boolean; onShowProfile: () => void }) {
  const [history, setHistory] = useState<ChatMessage[]>([])
  const [stream, setStream] = useState<ChatChunk | null>(null)
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState("")
  const [heard, setHeard] = useState<Utterance | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void api.invoke("chat:history").then(setHistory)
    void api.invoke("session:last-utterance").then((u) => setHeard(u))
    inputRef.current?.focus()
  }, [])
  useEvent("chat:message", (m) => {
    setHistory((h) => [...h, m])
    setStream(null)
  })
  // An early answer's question learns who asked it once their voice is known.
  useEvent("chat:updated", (m) => setHistory((h) => h.map((x) => (x.id === m.id ? m : x))))
  useEvent("chat:chunk", (c) => setStream((s) => (s && s.id === c.id ? { id: c.id, text: s.text + c.text } : c)))
  useEvent("chat:busy", setBusy)
  useEvent("chat:cleared", () => {
    setHistory([])
    setStream(null)
  })
  useEvent("session:utterance", (u) => setHeard(u))
  useEvent("session:state", (s) => {
    if (s.status === "idle") setHeard(null)
  })
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [history.length, stream?.text.length])

  const send = (text: string) => {
    if (!text.trim() || busy) return
    setInput("")
    void api.invoke("chat:send", text)
    inputRef.current?.focus()
  }
  const cards = toCards(history, stream)
  const heardTone = heard ? speakerTone(heard) : null
  // Before the first answer, a missing profile is the first thing to fix: the invitation takes the empty space.
  const [settings] = useSettings()
  const profileState = useProfileState()
  const invite = cards.length === 0 && settings !== null && !profileOf(settings) && profileState.status !== "reading" && profileState.status !== "writing"

  return (
    <>
      <div ref={listRef} className="scroll min-h-0 flex-1 space-y-2 px-2.5 py-2.5">
        {cards.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-6 py-7 text-center">
            <BrandMark className="h-8 w-8 opacity-60" />
            <p className="text-[11.5px] leading-relaxed text-slate-400">
              {handsFree ? t("Ask anything, or press Listen: questions from the meeting are answered here.") : t("Ask anything. Auto-answer is off.")}
            </p>
            {invite && (
              <div className="mt-3 flex w-full max-w-[360px] flex-col items-center gap-2 rounded-2xl border border-cyan-200/15 bg-cyan-400/[0.06] px-5 py-4">
                <FileUser className="h-6 w-6 text-spark" />
                <p className="text-[12px] leading-snug text-cyan-50">{t("Add your CV: answers will draw on your real background.")}</p>
                <Button variant="primary" size="md" className="mt-1 rounded-full px-4" onClick={importCv}>
                  <FileUser className="h-4 w-4" />
                  {t("Add your CV")}
                </Button>
                <p className="text-[10.5px] text-slate-500">{t("PDF, Word or text file.")}</p>
              </div>
            )}
          </div>
        )}
        {cards.map((card, i) => (
          <AnswerCard key={card.key} card={card} thinking={busy && i === cards.length - 1} />
        ))}
      </div>

      {listening && heard && heardTone && (
        <div className="flex items-center gap-2 border-t border-cyan-100/[0.08] px-2.5 py-1.5">
          <span className={cn("flex shrink-0 items-center gap-1 text-[10.5px] font-semibold", heardTone.text)}>
            <AudioLines className="h-3.5 w-3.5" />
            {heardTone.label}
          </span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-slate-400" title={heard.text}>
            {heard.text}
          </span>
          <Button variant="secondary" size="sm" className="h-6 rounded-full px-2.5 text-[11px]" disabled={busy} onClick={() => void api.invoke("chat:answer-last")} title={t("Answer the last thing heard")}>
            <MessageSquareReply className="h-3 w-3" /> {t("Answer")}
          </Button>
        </div>
      )}

      <ProfileBar onShow={onShowProfile} inviteAbove={invite} />
      <KeyBar />

      <form
        className="flex items-center gap-1.5 border-t border-cyan-100/[0.08] p-2"
        onSubmit={(e) => {
          e.preventDefault()
          send(input)
        }}
      >
        <div className="relative min-w-0 flex-1">
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            placeholder={busy ? t("Waiting for reply…") : t("Type a message")}
            className="h-8 w-full rounded-full border border-white/10 bg-white/[0.05] pl-3.5 pr-9 text-[13px] text-white placeholder:text-slate-500 focus:border-cyan-300/50 focus:outline-none"
          />
          <button
            type="submit"
            title={t("Send (Enter)")}
            disabled={busy || !input.trim()}
            className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-gradient-to-b from-cyan-300 to-sky-400 text-ink-950 transition-opacity disabled:opacity-30"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" className="rounded-full" onClick={() => api.invoke("chat:clear")} title={t("Clear conversation")} disabled={history.length === 0}>
          <Eraser className="h-3.5 w-3.5" />
        </Button>
      </form>
    </>
  )
}

/**
 * Your profile, under the answers: an invitation to add your CV while there is none, then the progress and the
 * outcome of reading it. The Settings tab shows the profile and edits it.
 */
function ProfileBar({ onShow, inviteAbove }: { onShow: () => void; inviteAbove: boolean }) {
  const [settings] = useSettings()
  const state = useProfileState()
  const [dismissed, setDismissed] = useState<ProfileState | null>(null)
  // The outcome stays a little while, then the bar makes room again.
  useEffect(() => {
    if (state.status !== "done") return
    const timer = setTimeout(() => setDismissed(state), 12_000)
    return () => clearTimeout(timer)
  }, [state])
  if (!settings) return null
  const profile = profileOf(settings)
  const bar = "flex items-center gap-2 border-t border-cyan-100/[0.08] px-2.5 py-1.5"
  if (state.status === "reading" || state.status === "writing") {
    return (
      <div className={bar}>
        <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-300" />
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-slate-300">{profileProgress(state)}</span>
      </div>
    )
  }
  if (state.status === "error" && state !== dismissed) {
    return (
      <div className={cn(bar, "bg-rose-400/[0.08]")}>
        <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" />
        <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-rose-100">{state.error}</span>
        <Button variant="secondary" size="sm" className="h-6 rounded-full px-2.5 text-[11px]" onClick={importCv}>
          {t("Try again")}
        </Button>
        <DismissButton onClick={() => setDismissed(state)} />
      </div>
    )
  }
  if (state.status === "done" && state !== dismissed && profile) {
    return (
      <div className={bar}>
        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-slate-200" title={profileHeadline(profile)}>
          {state.rewritten ? t("Profile ready: {name}", { name: profileHeadline(profile) }) : t("CV added. Its text is used as is.")}
        </span>
        <button type="button" className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200" onClick={onShow}>
          {t("Show")}
        </button>
        <DismissButton onClick={() => setDismissed(state)} />
      </div>
    )
  }
  if (profile || inviteAbove) return null
  return (
    <div className={cn(bar, "bg-cyan-400/[0.08]")}>
      <FileUser className="h-3.5 w-3.5 shrink-0 text-spark" />
      <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-cyan-50">{t("Add your CV: answers will draw on your real background.")}</span>
      <Button variant="primary" size="sm" className="h-6 rounded-full px-2.5 text-[11px]" onClick={importCv}>
        {t("Add your CV")}
      </Button>
    </div>
  )
}

/** Ask for a CV and make it the profile; progress and errors arrive as profile:state. */
function importCv() {
  void api.invoke("profile:import").catch(() => {})
}

function profileProgress(state: ProfileState): string {
  return state.status === "reading" ? t("Reading your CV…") : t("Writing your profile from {file}…", { file: state.file ?? "" })
}

function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="rounded-full p-0.5 text-slate-500 transition-colors hover:bg-white/10 hover:text-slate-200" onClick={onClick} title={t("Close")}>
      <X className="h-3 w-3" />
    </button>
  )
}

/**
 * The API key line under the answers: the model in use, or the way to add a key (answers need one). The form
 * opens from here, from the toolbar's key button and from the tray menu ("API key…").
 */
function KeyBar() {
  const [settings] = useSettings()
  const [form, setForm] = useState(false)
  // Opened from the tray or the toolbar; the pending flag covers a panel that wasn't loaded yet when it was asked.
  useEffect(() => {
    void api.invoke("ownkey:pending").then((pending) => pending && setForm(true))
  }, [])
  useEvent("ownkey:open", () => {
    setForm(true)
    void api.invoke("ownkey:pending")
  })
  if (form) return <OwnKeyForm current={settings?.ownKey ?? null} onClose={() => setForm(false)} />
  if (!settings) return null
  if (!settings.ownKey) {
    return (
      <div className="flex items-center gap-2 border-t border-cyan-100/[0.08] bg-cyan-400/[0.08] px-2.5 py-1.5">
        <KeyRound className="h-3.5 w-3.5 shrink-0 text-spark" />
        <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-cyan-50">{t("Add your API key to get answers.")}</span>
        <Button variant="primary" size="sm" className="h-6 rounded-full px-2.5 text-[11px]" onClick={() => setForm(true)}>
          {t("Add your API key")}
        </Button>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-1.5 border-t border-cyan-100/[0.08] px-2.5 py-1 text-[11px] text-slate-400">
      <KeyRound className="h-3 w-3 shrink-0 text-cyan-300/60" />
      <span className="min-w-0 flex-1 truncate" title={settings.ownKey.baseUrl}>
        {t("{model} at {host}", { model: settings.ownKey.model, host: hostOf(settings.ownKey.baseUrl) })}
      </span>
      <button type="button" className="font-semibold text-cyan-300 hover:text-cyan-200" onClick={() => setForm(true)}>
        {t("Change")}
      </button>
      <button type="button" className="font-semibold text-slate-400 hover:text-white" onClick={() => void api.invoke("ownkey:clear").catch(() => {})}>
        {t("Remove")}
      </button>
    </div>
  )
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** IPC rejections arrive as "Error invoking remote method '…': Error: <message>". */
function invokeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")
}

/**
 * The AI endpoint and its key: Claude, or any OpenAI-compatible API. The model list loads from the endpoint
 * when it offers one; Save checks everything with one tiny request.
 */
function OwnKeyForm({ current, onClose }: { current: OwnKeyView | null; onClose: () => void }) {
  const [baseUrl, setBaseUrl] = useState<string>(current?.baseUrl ?? OWN_KEY_PRESETS[0].baseUrl)
  const [key, setKey] = useState("")
  const [model, setModel] = useState(current?.model ?? OWN_KEY_PRESETS[0].model ?? "")
  const [models, setModels] = useState<string[]>([])
  const [modelsNote, setModelsNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keepsSavedKey = Boolean(current?.hasKey && current.baseUrl === baseUrl.trim().replace(/\/+$/, ""))

  const loadModels = async (url = baseUrl, apiKey = key) => {
    if (!/^https?:\/\/\S+/i.test(url.trim())) return
    setModelsNote(null)
    try {
      const list = await api.invoke("ownkey:models", { baseUrl: url, key: apiKey })
      setModels(list)
      setModelsNote(list.length ? null : t("This endpoint lists no models: type the model name."))
    } catch {
      setModels([])
      setModelsNote(t("Couldn't load the model list: type the model name."))
    }
  }
  useEffect(() => {
    if (current) void loadModels()
  }, [])

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await api.invoke("ownkey:save", { baseUrl, key, model })
      onClose()
    } catch (err) {
      setError(invokeError(err))
    } finally {
      setSaving(false)
    }
  }

  const field = "h-6 min-w-0 rounded-md border border-white/10 bg-white/[0.05] px-2 text-[11.5px] text-white placeholder:text-slate-500 focus:border-cyan-300/50 focus:outline-none"
  return (
    <form
      className="border-t border-cyan-100/[0.08] bg-ink-950/30 px-2.5 py-2 text-[11.5px] text-slate-300"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="mb-1.5 flex items-center gap-1.5">
        <KeyRound className="h-3 w-3 text-cyan-300/70" />
        <span className="font-semibold text-white">{t("API key")}</span>
        <span className="ml-auto flex gap-1">
          {OWN_KEY_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium", baseUrl === p.baseUrl ? "bg-cyan-300/15 text-cyan-50" : "text-slate-400 hover:bg-white/10 hover:text-white")}
              onClick={() => {
                setBaseUrl(p.baseUrl)
                if (p.model && (!model.trim() || baseUrl !== p.baseUrl)) setModel(p.model)
                else if (!p.model && model.startsWith("claude-")) setModel("")
                setModels([])
                void loadModels(p.baseUrl)
              }}
            >
              {p.label}
            </button>
          ))}
        </span>
      </div>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
        <label htmlFor="own-url" className="text-white/50">{t("API address")}</label>
        <input id="own-url" className={field} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} onBlur={() => void loadModels()} spellCheck={false} />
        <label htmlFor="own-key" className="text-white/50">{t("API key")}</label>
        <input
          id="own-key"
          type="password"
          className={field}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onBlur={() => void loadModels()}
          placeholder={keepsSavedKey ? t("Saved. Leave empty to keep it.") : baseUrl.includes("anthropic.com") ? "sk-ant-..." : t("Not needed for Ollama")}
          autoComplete="off"
        />
        <label htmlFor="own-model" className="text-white/50">{t("Model")}</label>
        <input id="own-model" className={field} value={model} onChange={(e) => setModel(e.target.value)} list="own-models" placeholder={t("Pick or type a model")} spellCheck={false} />
        <datalist id="own-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>
      {modelsNote && <p className="mt-1 text-[11px] text-white/40">{modelsNote}</p>}
      {error && <p className="selectable mt-1 text-[11px] text-rose-300">{error}</p>}
      <div className="mt-1.5 flex items-center gap-1">
        <span className="min-w-0 flex-1 text-[10.5px] leading-snug text-white/35">{t("Answers go straight to this provider. The key stays on this computer.")}</span>
        <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button type="submit" variant="primary" size="sm" className="h-6 px-2.5 text-[11px]" disabled={saving || !model.trim() || !baseUrl.trim()}>
          {saving ? t("Checking…") : t("Save")}
        </Button>
      </div>
    </form>
  )
}

/** A question and its answer; either can be missing (a screen analysis has no question, a reply may still be coming). */
interface Card {
  key: string
  question: ChatMessage | null
  answer: ChatMessage | null
  /** The reply streaming in, for the newest card. */
  stream: string | null
}

/** Pairs each question (heard in the meeting, or typed) with the answer that follows it. */
function toCards(history: ChatMessage[], stream: ChatChunk | null): Card[] {
  const cards: Card[] = []
  for (const m of history) {
    const last = cards[cards.length - 1]
    if (m.role === "user") cards.push({ key: m.id, question: m, answer: null, stream: null })
    else if (last && last.question && !last.answer) last.answer = m
    else cards.push({ key: m.id, question: null, answer: m, stream: null })
  }
  if (stream) {
    const last = cards[cards.length - 1]
    if (last && last.question && !last.answer) last.stream = stream.text
    else cards.push({ key: stream.id, question: null, answer: null, stream: stream.text })
  }
  return cards
}

/** Who asked: the voice heard in the meeting, or you when you typed it. */
function askerTone(question: ChatMessage): SpeakerTone {
  if (question.kind !== "auto") return speakerTone({ channel: "you", speaker: null })
  if (question.from) return speakerTone(question.from)
  return { ...speakerTone({ channel: null, speaker: null }), label: t("Heard") }
}

function AnswerCard({ card, thinking }: { card: Card; thinking: boolean }) {
  const { question, answer, stream } = card
  const tone = question ? askerTone(question) : null
  const failed = answer?.kind === "error"
  return (
    <article
      className={cn(
        "group relative animate-fade-in rounded-xl border border-l-2 border-white/[0.06] bg-white/[0.035]",
        failed ? "border-l-rose-400/70 bg-rose-500/[0.06]" : tone ? tone.bar : "border-l-cyan-300/50"
      )}
    >
      {question && tone && (
        <header className="flex items-start gap-2 px-3 pt-2.5" title={question.text}>
          <span className={cn("mt-px flex shrink-0 items-center gap-1 text-[10.5px] font-bold uppercase tracking-wide", tone.text)}>
            <span className={cn("h-1.5 w-1.5 rounded-full", tone.dot)} />
            {tone.label}
          </span>
          <p className="selectable line-clamp-2 min-w-0 flex-1 text-[12px] leading-snug text-slate-300/85">{question.text}</p>
        </header>
      )}
      {answer?.kind === "screenshot" && (
        <div className="flex items-center gap-1 px-3 pt-2.5 text-[10.5px] font-bold uppercase tracking-wide text-cyan-200/70">
          <ScanText className="h-3 w-3" /> {t("Screen")}
        </div>
      )}
      <div className="px-3 pb-2.5 pt-1.5">
        {answer ? (
          failed ? (
            <p className="selectable text-[12.5px] text-rose-200">{answer.text}</p>
          ) : (
            <Markdown text={answer.text} />
          )
        ) : stream !== null ? (
          <>
            <Markdown text={stream} />
            <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-cyan-200/80 align-middle" />
          </>
        ) : thinking ? (
          <p className="animate-pulse text-[11.5px] text-slate-400">{t("Thinking…")}</p>
        ) : null}
      </div>
      {answer && !failed && <CopyButton text={answer.text} />}
    </article>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (await copyText(markdownToPlain(text))) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      title={t("Copy")}
      className="absolute right-1.5 top-1.5 rounded-full p-1 text-slate-400 opacity-0 transition-opacity hover:bg-white/10 hover:text-white group-hover:opacity-100"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
    </button>
  )
}

interface Turn {
  side: "you" | "them" | "other"
  /** Who spoke, in the interface language; none for the words still being recognised. */
  tone: SpeakerTone | null
  texts: string[]
}

/** Consecutive lines from the same speaker become one turn, like a chat. */
function toTurns(lines: TranscriptLine[]): Turn[] {
  const turns: Turn[] = []
  for (const l of lines) {
    const side = l.channel ?? "other"
    const tone = l.channel || l.speaker !== null ? speakerTone(l) : null
    const last = turns[turns.length - 1]
    if (last && last.side === side && last.tone?.label === tone?.label) last.texts.push(l.text)
    else turns.push({ side, tone, texts: [l.text] })
  }
  return turns
}

function Transcript(props: {
  status: string
  connected: boolean
  source: AudioSource
  notice: string | null
  lines: TranscriptLine[]
  interim: Interim
  onSource: (s: AudioSource) => void
  deviceId: string
  onDevice: (id: string) => void
  /** Suggested questions while listening; off sends nothing to the AI for them. */
  suggestions: boolean
  onSuggestions: (on: boolean) => void
}) {
  const { status, connected, source, notice, lines, interim, onSource, deviceId, onDevice, suggestions, onSuggestions } = props
  const ref = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState<"copied" | "empty" | null>(null)
  const live = [interim.them, interim.you, interim.other].filter(Boolean).join(" ")
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight })
  }, [lines.length, live])

  const turns = toTurns(lines)
  // The whole conversation, from the main process: the one going on, else the last one saved.
  const copy = async () => {
    const done = await api.invoke("transcripts:copy").catch(() => false)
    setCopied(done ? "copied" : "empty")
    setTimeout(() => setCopied(null), 1500)
  }

  return (
    <>
      {notice && <div className="mx-2.5 mt-2 rounded-lg border border-amber-300/25 bg-amber-400/10 px-2.5 py-1 text-[11px] text-amber-200">{notice}</div>}
      {status === "idle" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-4 text-center">
          <AudioLines className="h-7 w-7 text-cyan-300/50" />
          <p className="text-[11.5px] text-slate-400">{t("The live transcript shows here while listening.")}</p>
          <Button variant="primary" size="sm" className="rounded-full px-3.5" onClick={() => void api.invoke("session:start").catch(() => {})}>
            <Mic className="h-3.5 w-3.5" /> {t("Start listening")}
          </Button>
        </div>
      ) : (
        <div ref={ref} className="scroll selectable min-h-0 flex-1 space-y-2.5 px-2.5 py-2.5 text-[12.5px] leading-relaxed">
          {turns.map((turn, i) => <TurnView key={i} turn={turn} />)}
          {(["them", "other", "you"] as const).map((side) => {
            const words = interim[side]
            return words ? <TurnView key={`live-${side}`} turn={{ side, tone: null, texts: [words] }} live /> : null
          })}
          {turns.length === 0 && !live && <p className="text-slate-500">{connected ? t("Listening…") : t("Starting…")}</p>}
        </div>
      )}
      <div className="flex items-center gap-1 border-t border-cyan-100/[0.08] p-2">
        <Select value={source} onChange={(e) => onSource(e.target.value as AudioSource)} className="h-7 min-w-0 flex-1 rounded-full px-2.5 py-0 text-[11px]" title={t("What to transcribe")}>
          {(Object.keys(AUDIO_SOURCE_LABELS) as AudioSource[]).map((s) => <option key={s} value={s}>{t(AUDIO_SOURCE_LABELS[s])}</option>)}
        </Select>
        {source !== "system" && <MicPicker value={deviceId} onChange={onDevice} />}
        <label
          className="flex shrink-0 cursor-pointer items-center gap-1.5 px-1.5 text-[11px] font-semibold text-slate-300"
          title={t("Suggested questions while listening. Off: just the transcript, nothing is sent to the AI for suggestions.")}
        >
          {t("Suggestions")}
          <Toggle size="sm" checked={suggestions} onChange={onSuggestions} label={t("Suggested questions")} />
        </label>
        <Button
          variant="secondary"
          size="sm"
          className="h-7 shrink-0 rounded-full px-2.5 text-[11.5px]"
          onClick={() => void copy()}
          title={status === "idle" ? t("Copy the last conversation") : t("Copy the whole conversation")}
        >
          {copied === "copied" ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
          {copied === "copied" ? t("Copied") : copied === "empty" ? t("Nothing to copy") : t("Copy")}
        </Button>
      </div>
    </>
  )
}

const PICK = "h-7 w-[190px] shrink-0 rounded-full px-2.5 py-0 text-[11.5px]"

/** What changes from one meeting to the next. Instructions and shortcuts live in settings.json. */
function SettingsTab({ settings, update }: {
  settings: SettingsView
  update: (patch: Partial<SettingsView>) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  if (editing) return <ProfileEditor profile={profileOf(settings)} onClose={() => setEditing(false)} />
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="scroll min-h-0 flex-1 divide-y divide-cyan-100/[0.06] px-3">
        <ProfileRow profile={profileOf(settings)} onEdit={() => setEditing(true)} />
        <SettingRow label={t("Meeting language")} hint={t("The language spoken in the meeting.")}>
          <Select value={settings.audioLanguage} onChange={(e) => void update({ audioLanguage: e.target.value as LanguageCode })} className={PICK} aria-label={t("Meeting language")}>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("Answer language")} hint={t("For answers and the meeting report.")}>
          <Select value={settings.outputLanguage} onChange={(e) => void update({ outputLanguage: e.target.value as LanguageCode })} className={PICK} aria-label={t("Answer language")}>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("Audio source")} hint={t("System audio is the call; the microphone is you.")}>
          <Select value={settings.audioSource} onChange={(e) => void update({ audioSource: e.target.value as AudioSource })} className={PICK} aria-label={t("Audio source")}>
            {(Object.keys(AUDIO_SOURCE_LABELS) as AudioSource[]).map((s) => <option key={s} value={s}>{t(AUDIO_SOURCE_LABELS[s])}</option>)}
          </Select>
        </SettingRow>
        {settings.audioSource !== "system" && (
          <SettingRow label={t("Microphone")}>
            <MicPicker value={settings.audioDeviceId} onChange={(id) => void update({ audioDeviceId: id })} className={PICK} />
          </SettingRow>
        )}
        <SettingRow label={t("Auto-answer")} hint={t("Answers questions heard in the meeting by itself.")}>
          <Select value={settings.autoAnswer} onChange={(e) => void update({ autoAnswer: e.target.value as AutoAnswerMode })} className={PICK} aria-label={t("Auto-answer")}>
            {(Object.keys(AUTO_ANSWER_LABELS) as AutoAnswerMode[]).map((m) => <option key={m} value={m}>{t(AUTO_ANSWER_LABELS[m])}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("Answer length")}>
          <Select value={settings.answerLength} onChange={(e) => void update({ answerLength: e.target.value as AnswerLength })} className={PICK} aria-label={t("Answer length")}>
            {(Object.keys(ANSWER_LENGTHS) as AnswerLength[]).map((l) => <option key={l} value={l}>{t(ANSWER_LENGTHS[l].label)}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("Suggested questions")} hint={t("Off: just the transcript, nothing is sent to the AI for them.")}>
          <Toggle checked={settings.suggestions} onChange={(on) => void update({ suggestions: on })} label={t("Suggested questions")} />
        </SettingRow>
        <SettingRow label={t("Stealth mode")} hint={t("Hidden from screen sharing, recordings and screenshots.")}>
          <Toggle checked={settings.stealth} onChange={(on) => void update({ stealth: on })} label={t("Stealth mode")} />
        </SettingRow>
      </div>
      <div className="flex items-center gap-1 border-t border-cyan-100/[0.08] p-2">
        <Button variant="ghost" size="sm" className="h-6 rounded-full px-2.5 text-[11px]" onClick={() => void api.invoke("transcripts:reveal")} title={t("Every session is saved as a text file in Documents/Transcript AI.")}>
          <FolderOpen className="h-3 w-3" /> {t("Saved transcripts")}
        </Button>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 truncate text-[10.5px] text-slate-500" title={`Transcript AI ${settings.version}`}>
          <BrandMark className="h-3 w-3 opacity-70" />
          Transcript AI v{settings.version}
        </span>
      </div>
    </div>
  )
}

/** Your profile: which one the answers use, and the ways to change it. */
function ProfileRow({ profile, onEdit }: { profile: string; onEdit: () => void }) {
  const state = useProfileState()
  const working = state.status === "reading" || state.status === "writing"
  const remove = () => {
    if (window.confirm(t("Remove your profile? Answers stay general until you add a CV again."))) void api.invoke("profile:clear")
  }
  const hint = working ? profileProgress(state) : profile ? profileHeadline(profile) : t("No CV yet: answers stay general.")
  return (
    <div>
      <SettingRow label={t("Your profile")} hint={hint}>
        {profile ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="sm" className="h-6 rounded-full px-2 text-[11px]" onClick={onEdit} disabled={working}>
              {t("Edit")}
            </Button>
            <Button variant="secondary" size="sm" className="h-6 rounded-full px-2.5 text-[11px]" onClick={importCv} disabled={working} title={t("Choose your CV")}>
              {working ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <FileUser className="h-3 w-3" />}
              {t("Replace")}
            </Button>
            <Button variant="ghost" size="sm" className="h-6 rounded-full px-2 text-[11px] text-slate-400" onClick={remove} disabled={working}>
              {t("Remove")}
            </Button>
          </div>
        ) : (
          <Button variant="primary" size="sm" className="h-7 shrink-0 rounded-full px-3 text-[11.5px]" onClick={importCv} disabled={working}>
            {working ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <FileUser className="h-3.5 w-3.5" />}
            {t("Add your CV")}
          </Button>
        )}
      </SettingRow>
      {state.status === "error" && <p className="pb-1 text-[11px] leading-snug text-rose-300">{state.error}</p>}
    </div>
  )
}

/** The profile as text, as the answers read it: fix what the AI got wrong, add the job you're applying for. */
function ProfileEditor({ profile, onClose }: { profile: string; onClose: () => void }) {
  const [text, setText] = useState(profile)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    try {
      await api.invoke("profile:save", text)
      onClose()
    } catch (err) {
      setError(invokeError(err))
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-100">
        <UserRoundPen className="h-4 w-4 text-cyan-300" />
        {t("Your profile")}
      </div>
      <p className="text-[11px] leading-snug text-slate-400">{t("Answers draw on this profile. Edit it freely, to add the job you're applying for, for one.")}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        aria-label={t("Your profile")}
        className="selectable scroll min-h-0 flex-1 resize-none rounded-xl border border-cyan-100/10 bg-ink-950/60 p-2.5 text-[12px] leading-relaxed text-slate-100 outline-none focus:border-cyan-300/40"
      />
      {error && <p className="text-[11px] text-rose-300">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" className="h-7 rounded-full px-3 text-[11.5px]" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button variant="primary" size="sm" className="h-7 rounded-full px-3 text-[11.5px]" onClick={() => void save()}>
          {t("Save")}
        </Button>
      </div>
    </div>
  )
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[42px] items-center gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-semibold text-slate-100" title={label}>{label}</div>
        {hint && <p className="line-clamp-2 text-[10.5px] leading-snug text-slate-400">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

/** The microphone to listen with; the list is read again whenever it is opened, so new devices show up. */
function MicPicker({ value, onChange, className }: { value: string; onChange: (id: string) => void; className?: string }) {
  const [devices, setDevices] = useState<AudioInputDevice[]>([])
  const refresh = () => void listAudioInputs().then(setDevices).catch(() => setDevices([]))
  useEffect(refresh, [])
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} onFocus={refresh} className={className ?? "h-7 min-w-0 flex-1 rounded-full px-2.5 py-0 text-[11px]"} title={t("Microphone")}>
      <option value="">{t("Default microphone")}</option>
      {devices.map((d) => (
        <option key={d.id} value={d.id}>
          {d.isMonitor ? t("{label} (system audio)", { label: d.label }) : d.label}
        </option>
      ))}
      {value && !devices.some((d) => d.id === value) && <option value={value}>{t("Previously selected device (unplugged)")}</option>}
    </Select>
  )
}

/** The other side on the left, each voice with its name and colour once they are told apart; you on the right. */
function TurnView({ turn, live }: { turn: Turn; live?: boolean }) {
  const mine = turn.side === "you"
  return (
    <div className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
      {turn.tone && (
        <span className={cn("mb-0.5 flex items-center gap-1 px-1 text-[10.5px] font-bold uppercase tracking-wide", turn.tone.text)}>
          <span className={cn("h-1.5 w-1.5 rounded-full", turn.tone.dot)} />
          {turn.tone.label}
        </span>
      )}
      <div
        className={cn(
          "max-w-[88%] space-y-1 rounded-2xl px-3 py-1.5",
          mine ? "rounded-br-md bg-emerald-400/[0.12] text-emerald-50/90" : "rounded-bl-md bg-white/[0.06] text-slate-100/90",
          live && "italic opacity-70"
        )}
      >
        {turn.texts.map((line, i) => <p key={i}>{line}</p>)}
      </div>
    </div>
  )
}

/** Microphone and system-audio meters; dimmed when that source is not captured. */
function Levels({ levels }: { levels: AudioLevels }) {
  return (
    <div className="mr-1 flex items-center gap-2">
      <Meter icon={<Mic className="h-3 w-3" />} level={levels.microphone} title={t("Microphone")} />
      <Meter icon={<Volume2 className="h-3 w-3" />} level={levels.system} title={t("System audio")} />
    </div>
  )
}

function Meter({ icon, level, title }: { icon: React.ReactNode; level: number | null; title: string }) {
  const active = level !== null
  const pct = Math.round((level ?? 0) * 100)
  return (
    <div className={cn("flex items-center gap-1", active ? "text-white/70" : "text-white/25")} title={active ? `${title}: ${pct}%` : t("{title}: not captured", { title })}>
      {icon}
      <div className="h-1 w-9 overflow-hidden rounded-full bg-white/10">
        <div className={cn("h-full rounded-full transition-[width] duration-100", pct > 70 ? "bg-rose-400" : "bg-emerald-400")} style={{ width: `${active ? Math.max(pct, 2) : 0}%` }} />
      </div>
    </div>
  )
}

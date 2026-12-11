import { useState } from "react"
import { Captions, Check, EyeOff, FileUser, KeyRound, LoaderCircle, MessagesSquare, Mic, Pause, Play, Power, ScanText, SlidersHorizontal, X } from "lucide-react"
import { DEFAULT_SHORTCUTS, profileOf } from "@shared/types"
import { t } from "@shared/i18n"
import { api, shortcutLabel } from "@/lib/api"
import { useElapsed, useFitWindow, useProfileState, useSessionState, useSettings, useWindowsState } from "@/lib/hooks"
import type { PanelTab } from "@shared/types"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/badge"
import { BrandMark } from "@/components/brand"
import { cn } from "@/lib/utils"

/** The always-on-top toolbar. Everything else hangs off it. */
export function MainWindow() {
  const ref = useFitWindow<HTMLDivElement>()
  const session = useSessionState()
  const windows = useWindowsState()
  const [settings] = useSettings()
  const KEYS = settings?.shortcuts ?? DEFAULT_SHORTCUTS
  // No API key yet: answers need one, so the way to add it sits next to the other buttons.
  const noKey = settings !== null && !settings.ownKey
  // No profile yet: answers stay general until a CV is added, so the way to add one sits here too.
  const profile = useProfileState()
  const readingCv = profile.status === "reading" || profile.status === "writing"
  const noProfile = settings !== null && !profileOf(settings)
  const elapsed = useElapsed(session.startedAt)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<unknown>) => {
    try {
      setError(null)
      await action()
    } catch (err) {
      setError((err as Error).message)
      setTimeout(() => setError(null), 6000)
    }
  }

  const listen = () =>
    run(async () => {
      await api.invoke("panel:show", "transcript")
      await api.invoke("session:start")
    })
  const finish = () =>
    run(async () => {
      // Every finished session becomes a meeting and a .txt in Documents/Transcript AI: the file manager opens on it.
      const meeting = await api.invoke("session:finish")
      if (!meeting) return
      await api.invoke("transcripts:reveal")
    })
  const screenshot = () =>
    run(async () => {
      await api.invoke("panel:show", "answers")
      await api.invoke("chat:screenshot")
    })
  const showing = (tab: PanelTab) => windows.chat && windows.panelTab === tab

  const live = session.status === "recording"
  const paused = session.status === "paused"
  const connecting = session.status === "connecting"

  return (
    <div ref={ref} className="inline-block p-1">
      <div className="glass drag flex h-11 items-center gap-0.5 rounded-full px-1.5">
        {/* The mark doubles as the handle to drag the toolbar by. */}
        <span className="flex h-8 items-center px-1.5" title="Transcript AI">
          <BrandMark className="h-5 w-5" />
        </span>

        {session.status === "idle" ? (
          <Button variant="primary" size="md" className="ml-0.5 rounded-full px-3.5" onClick={listen} title={t("Start listening ({shortcut})", { shortcut: shortcutLabel(KEYS.listen) })}>
            <Mic className="h-4 w-4" />
            {t("Listen")}
          </Button>
        ) : (
          <div className="ml-0.5 flex items-center gap-0.5">
            {/* The timer doubles as the live-transcript toggle: closing that window must not strand the session. */}
            <button
              type="button"
              onClick={() => api.invoke("panel:toggle", "transcript")}
              title={showing("transcript") ? t("Hide the live transcript") : t("Show the live transcript")}
              className={cn(
                "flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-colors",
                live ? "border-rose-300/30 bg-rose-400/10 text-rose-200 hover:bg-rose-400/20" : "border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/10",
                showing("transcript") && "ring-1 ring-inset ring-cyan-300/40"
              )}
            >
              <Dot className={cn("bg-slate-400", live && "animate-pulse bg-rose-400", paused && "bg-amber-400", connecting && "animate-pulse bg-cyan-300")} />
              {elapsed}
              <Captions className="h-4 w-4 opacity-80" />
            </button>
            {live && (
              <ToolButton onClick={() => run(() => api.invoke("session:pause"))} title={t("Pause")}>
                <Pause className="h-4 w-4" />
              </ToolButton>
            )}
            {paused && (
              <ToolButton onClick={() => run(() => api.invoke("session:resume"))} title={t("Resume")}>
                <Play className="h-4 w-4" />
              </ToolButton>
            )}
            <ToolButton className="text-emerald-300 hover:text-emerald-200" onClick={finish} title={t("Finish and save meeting")}>
              <Check className="h-4 w-4" />
            </ToolButton>
            <ToolButton className="text-slate-400" onClick={() => run(() => api.invoke("session:cancel"))} title={t("Discard session")}>
              <X className="h-4 w-4" />
            </ToolButton>
          </div>
        )}

        <Divider />

        <ToolButton active={showing("answers")} onClick={() => api.invoke("panel:toggle", "answers")} title={t("Answers and chat ({shortcut})", { shortcut: shortcutLabel(KEYS.chat) })}>
          <MessagesSquare className="h-4 w-4" />
        </ToolButton>
        <ToolButton onClick={screenshot} title={t("Analyze screen ({shortcut})", { shortcut: shortcutLabel(KEYS.screenshot) })}>
          <ScanText className="h-4 w-4" />
        </ToolButton>
        {/* Settings for the next meeting open in the panel. */}
        <ToolButton active={showing("settings")} onClick={() => api.invoke("panel:toggle", "settings")} title={t("Settings")}>
          <SlidersHorizontal className="h-4 w-4" />
        </ToolButton>
        {noKey && (
          <ToolButton className="relative text-cyan-200" onClick={() => api.invoke("ownkey:show")} title={t("Add your API key")}>
            <KeyRound className="h-4 w-4" />
            <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-spark" />
          </ToolButton>
        )}
        {(noProfile || readingCv) && (
          <ToolButton className="relative text-cyan-200" disabled={readingCv} onClick={() => run(() => api.invoke("profile:import"))} title={readingCv ? t("Reading your CV…") : t("Add your CV")}>
            {readingCv ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileUser className="h-4 w-4" />}
            {!readingCv && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-spark" />}
          </ToolButton>
        )}

        <Divider />

        <ToolButton onClick={() => api.invoke("windows:toggle-all")} title={t("Hide all windows ({shortcut})", { shortcut: shortcutLabel(KEYS.toggleAll) })}>
          <EyeOff className="h-4 w-4" />
        </ToolButton>
        <ToolButton className="text-rose-300/80 hover:text-rose-300" onClick={() => api.invoke("app:quit")} title={t("Quit Transcript AI")}>
          <Power className="h-4 w-4" />
        </ToolButton>
      </div>
      {(error || session.notice) && (
        <div className="mt-1 max-w-[520px] truncate rounded-xl border border-amber-300/20 bg-ink-900/95 px-3 py-1 text-xs text-amber-200">{error ?? session.notice}</div>
      )}
    </div>
  )
}

/** A round toolbar button; `active` when the panel tab it opens is showing. */
function ToolButton({ active, className, ...props }: React.ComponentProps<typeof Button> & { active?: boolean }) {
  return <Button variant={active ? "secondary" : "ghost"} size="icon" className={cn("rounded-full", className)} {...props} />
}

function Divider() {
  return <span className="mx-1 h-5 w-px bg-cyan-100/[0.12]" />
}

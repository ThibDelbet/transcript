import { EventEmitter } from "node:events"
import path from "node:path"
import { activePromptOf, type ProfileState, type Settings } from "../../shared/types"
import { cleanProfile, PROFILE_INSTRUCTIONS, readCvFile } from "./cv"
import { describeError, type Llm } from "./llm"
import type { Logger } from "./logger"

interface ProfileDeps {
  settings: { get(): Settings; update(patch: Partial<Settings>): Settings }
  llm: Pick<Llm, "chat">
  logger: Pick<Logger, "info" | "warn">
}

/**
 * Your profile, which every answer draws on: the active prompt's notes. A CV fills it: its text is read here,
 * then the AI writes a tidy profile from it when an API key is set; without one, the CV's text goes in as is.
 *
 * Events: "state" (ProfileState)
 */
export class ProfileService extends EventEmitter {
  private current: ProfileState = { status: "idle" }

  constructor(private readonly deps: ProfileDeps) {
    super()
  }

  state(): ProfileState {
    return this.current
  }

  busy(): boolean {
    return this.current.status === "reading" || this.current.status === "writing"
  }

  /** Read a CV file and make it the profile. Resolves with the final state, an error included. */
  async importCv(file: string): Promise<ProfileState> {
    if (this.busy()) return this.current
    const name = path.basename(file)
    this.set({ status: "reading", file: name })
    try {
      const cv = await readCvFile(file)
      let profile = cv
      let rewritten = false
      if (this.deps.settings.get().ownKey) {
        this.set({ status: "writing", file: name })
        try {
          const written = cleanProfile((await this.deps.llm.chat(this.messages(cv), undefined, "report")).text)
          if (written) {
            profile = written
            rewritten = true
          }
        } catch (err) {
          this.deps.logger.warn("profile", "the AI could not write the profile; the CV's text is used as is", describeError(err))
        }
      }
      this.save(profile)
      this.deps.logger.info("profile", "profile set from a CV", { chars: profile.length, rewritten })
      return this.set({ status: "done", file: name, rewritten })
    } catch (err) {
      this.deps.logger.warn("profile", "could not read the CV", (err as Error).message)
      return this.set({ status: "error", file: name, error: (err as Error).message })
    }
  }

  /** The profile as the user edited it. */
  save(profile: string): void {
    const settings = this.deps.settings.get()
    const target = activePromptOf(settings)
    if (!target) return
    const notes = profile.trim()
    this.deps.settings.update({ prompts: settings.prompts.map((p) => (p.id === target.id ? { ...p, notes } : p)) })
  }

  clear(): void {
    this.save("")
    this.set({ status: "idle" })
  }

  private messages(cv: string) {
    return [
      { role: "system" as const, content: PROFILE_INSTRUCTIONS },
      { role: "user" as const, content: `<cv>\n${cv}\n</cv>` }
    ]
  }

  private set(state: ProfileState): ProfileState {
    this.current = state
    this.emit("state", state)
    return state
  }
}

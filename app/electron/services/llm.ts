import OpenAI from "openai"
import type Anthropic from "@anthropic-ai/sdk"
import { anthropicClient, claudeChat, claudeVision, isAnthropicUrl } from "./claude"
import { getLanguage, type LanguageCode, type OwnKey } from "../../shared/types"
import { describeOwnKeyError, PLAIN_BOX, reasoningFor, type SecretBox } from "./ownKey"
import type { SettingsStore } from "./settings"
import { t } from "../../shared/i18n"

export interface LlmMessage {
  role: "system" | "user" | "assistant"
  content: string
}

export interface LlmResult {
  text: string
  tokens: number
}

/** What a request is for: Claude thinks a little longer for screen analyses and reports than for live answers. */
export type LlmTask = "answer" | "auto" | "suggest" | "vision" | "report"

interface Route {
  client: OpenAI
  model: string
  own: OwnKey
  /** Set when the endpoint is Anthropic: requests go through the Claude SDK instead. */
  claude: Anthropic | null
}

/**
 * Chat and vision through the configured endpoint: the Anthropic API through its SDK, or any
 * OpenAI-compatible API (OpenAI, OpenRouter, Ollama...) through the OpenAI client.
 */
export class Llm {
  private own: { signature: string; client: OpenAI; claude: Anthropic | null } | null = null

  constructor(
    private readonly settings: Pick<SettingsStore, "get">,
    private readonly box: SecretBox = PLAIN_BOX
  ) {}

  languageInstruction(code?: LanguageCode): string {
    return getLanguage(code ?? this.settings.get().outputLanguage).instruction
  }

  /** Read per request: the key can be set, changed or removed at any time. */
  private route(): Route {
    const own = this.settings.get().ownKey
    if (!own) throw Object.assign(new Error(t("Add your API key to get answers: tray menu, API key.")), { ownKey: true })
    const key = own.key ? this.box.decrypt(own.key) : ""
    const signature = `${own.baseUrl}\n${key}`
    if (this.own?.signature !== signature) {
      this.own = {
        signature,
        client: new OpenAI({ apiKey: key || "none", baseURL: own.baseUrl, maxRetries: 1, timeout: 90_000 }),
        claude: isAnthropicUrl(own.baseUrl) ? anthropicClient(key) : null
      }
    }
    return { client: this.own.client, model: own.model, own, claude: this.own.claude }
  }

  /** Chat completion; streams through `onChunk` when provided. */
  async chat(messages: LlmMessage[], onChunk?: (delta: string) => void, task: LlmTask = "answer"): Promise<LlmResult> {
    const route = this.route()
    const params = { model: route.model, messages, ...reasoningFor(route.model) }
    try {
      if (route.claude) return await claudeChat(route.claude, route.model, messages, task, onChunk)
      if (!onChunk) {
        const res = await route.client.chat.completions.create(params)
        return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens ?? 0 }
      }
      const stream = await route.client.chat.completions.create({ ...params, stream: true, stream_options: { include_usage: true } })
      let text = ""
      let tokens = 0
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content
        if (delta) {
          text += delta
          onChunk(delta)
        }
        if (chunk.usage?.total_tokens) tokens = chunk.usage.total_tokens
      }
      return { text, tokens }
    } catch (err) {
      throw describeOwnKeyError(err, route.own)
    }
  }

  /** Describe a JPEG screenshot. */
  async vision(base64Jpeg: string, prompt: string, system?: string): Promise<LlmResult> {
    const route = this.route()
    try {
      if (route.claude) return await claudeVision(route.claude, route.model, base64Jpeg, prompt, system)
      const res = await route.client.chat.completions.create({
        model: route.model,
        ...reasoningFor(route.model),
        messages: [
          ...(system ? [{ role: "system" as const, content: system }] : []),
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` } }
            ]
          }
        ]
      })
      return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens ?? 0 }
    } catch (err) {
      throw describeOwnKeyError(err, route.own)
    }
  }
}

/** An AI failure in words a person can act on (provider errors are already worded by describeOwnKeyError). */
export function describeError(err: unknown): string {
  if (err instanceof Error && (err as { ownKey?: boolean }).ownKey) return err.message
  const message = err instanceof Error ? err.message : String(err)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network|Connection error/i.test(message)) return t("Cannot reach the AI provider. Check your internet connection.")
  return message
}

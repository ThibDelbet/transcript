import Anthropic from "@anthropic-ai/sdk"
import { t } from "../../shared/i18n"
import type { LlmMessage, LlmResult, LlmTask } from "./llm"

/**
 * Claude through the official Anthropic SDK, used when the own-key address is api.anthropic.com.
 * The rest of the app speaks the OpenAI chat format; this file translates it to the Messages API.
 */

export const ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1"

export function isAnthropicUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).host === "api.anthropic.com"
  } catch {
    return false
  }
}

export function anthropicClient(apiKey: string, opts: { maxRetries?: number; timeout?: number; fetch?: typeof fetch } = {}): Anthropic {
  // The SDK adds /v1 itself.
  return new Anthropic({ apiKey, baseURL: "https://api.anthropic.com", maxRetries: opts.maxRetries ?? 1, timeout: opts.timeout ?? 90_000, fetch: opts.fetch })
}

/** Models that accept output_config.effort (Haiku 4.5 and older reject it). */
function supportsEffort(model: string): boolean {
  return /^claude-(fable|mythos|opus-5|sonnet-5|haiku-5|opus-4-[5-8]|sonnet-4-6)/.test(model)
}

/** Models where the server-side refusal fallback ("default" form) is available. */
function supportsFallback(model: string): boolean {
  return /^claude-(fable-5-1|opus-5-5|opus-5|sonnet-5-5)$/.test(model)
}

/**
 * Live answers must arrive while the question is still fresh: low effort keeps the thinking short.
 * Screen analysis (often a coding task) and reports get a little more room.
 */
function effortFor(task: LlmTask): "low" | "medium" {
  return task === "vision" || task === "report" ? "medium" : "low"
}

export function claudeParams(model: string, task: LlmTask) {
  return {
    ...(supportsEffort(model) ? { output_config: { effort: effortFor(task) } } : {}),
    ...(supportsFallback(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {})
  }
}

/**
 * OpenAI-style messages to the Messages API shape: every system entry joins the top-level system
 * (the stable prompt first, cached), the conversation must open with a user turn and end with one.
 */
export function toClaudeMessages(messages: LlmMessage[]): {
  system: Anthropic.Beta.BetaTextBlockParam[]
  messages: Anthropic.Beta.BetaMessageParam[]
} {
  const system: Anthropic.Beta.BetaTextBlockParam[] = messages
    .filter((m) => m.role === "system" && m.content.trim())
    .map((m) => ({ type: "text", text: m.content }))
  if (system[0]) system[0].cache_control = { type: "ephemeral" }

  const turns: Anthropic.Beta.BetaMessageParam[] = messages
    .filter((m): m is LlmMessage & { role: "user" | "assistant" } => m.role !== "system" && Boolean(m.content.trim()))
    .map((m) => ({ role: m.role, content: m.content }))
  if (turns[0]?.role !== "user") turns.unshift({ role: "user", content: "(Début de la conversation.)" })
  if (turns[turns.length - 1].role !== "user") turns.push({ role: "user", content: "Continue." })
  return { system, messages: turns }
}

function refusalError(): Error {
  return Object.assign(new Error(t("Claude declined to answer this request.")), { ownKey: true })
}

export async function claudeChat(
  client: Anthropic,
  model: string,
  messages: LlmMessage[],
  task: LlmTask,
  onChunk?: (delta: string) => void
): Promise<LlmResult> {
  const { system, messages: turns } = toClaudeMessages(messages)
  const params = { model, max_tokens: onChunk ? 32_000 : 16_000, system, messages: turns, ...claudeParams(model, task) }

  if (!onChunk) {
    const res = await client.beta.messages.create(params)
    if (res.stop_reason === "refusal") throw refusalError()
    return { text: textOf(res.content), tokens: res.usage.input_tokens + res.usage.output_tokens }
  }

  const stream = client.beta.messages.stream(params)
  let text = ""
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      text += event.delta.text
      onChunk(event.delta.text)
    }
  }
  const final = await stream.finalMessage()
  if (final.stop_reason === "refusal" && !text) throw refusalError()
  return { text, tokens: final.usage.input_tokens + final.usage.output_tokens }
}

export async function claudeVision(client: Anthropic, model: string, base64Jpeg: string, prompt: string, systemText?: string): Promise<LlmResult> {
  const res = await client.beta.messages.create({
    model,
    max_tokens: 16_000,
    ...(systemText ? { system: systemText } : {}),
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64Jpeg } },
          { type: "text", text: prompt }
        ]
      }
    ],
    ...claudeParams(model, "vision")
  })
  if (res.stop_reason === "refusal") throw refusalError()
  return { text: textOf(res.content), tokens: res.usage.input_tokens + res.usage.output_tokens }
}

/** Model ids for the own-key form's list, newest first as the API returns them. */
export async function claudeModels(client: Anthropic): Promise<string[]> {
  const ids: string[] = []
  for await (const m of client.models.list()) ids.push(m.id)
  return ids
}

/** One tiny request to check the key and the model before saving. */
export async function claudePing(client: Anthropic, model: string): Promise<void> {
  const res = await client.beta.messages.create({
    model,
    max_tokens: 256,
    messages: [{ role: "user", content: "Reply with the word OK." }],
    ...claudeParams(model, "answer")
  })
  void res
}

function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
}

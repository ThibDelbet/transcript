import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { anthropicClient, claudeChat, claudeParams, isAnthropicUrl, toClaudeMessages } from "../electron/services/claude"
import { OwnKeyService, PLAIN_BOX } from "../electron/services/ownKey"
import { SettingsStore } from "../electron/services/settings"

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})
function store(): SettingsStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-ai-claude-"))
  dirs.push(dir)
  return new SettingsStore(path.join(dir, "settings.json"))
}

interface Call {
  url: string
  headers: Headers
  body: Record<string, unknown>
}

/** A stand-in for api.anthropic.com: records each request and answers like the Messages API. */
function fakeAnthropic(calls: Call[], opts: { stream?: boolean; stopReason?: string } = {}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    calls.push({ url, headers: new Headers(init?.headers), body })
    if (url.includes("/v1/models")) {
      return Response.json({ data: [{ id: "claude-opus-5-5", type: "model" }, { id: "claude-haiku-5-5", type: "model" }], has_more: false, first_id: "a", last_id: "b" })
    }
    const message = { id: "msg_1", type: "message", role: "assistant", model: body.model, stop_sequence: null }
    if (!body.stream) {
      return Response.json({ ...message, content: [{ type: "text", text: "OK" }], stop_reason: opts.stopReason ?? "end_turn", usage: { input_tokens: 3, output_tokens: 1 } })
    }
    const events = [
      ["message_start", { type: "message_start", message: { ...message, content: [], stop_reason: null, usage: { input_tokens: 3, output_tokens: 0 } } }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Bon" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "jour" } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } }],
      ["message_stop", { type: "message_stop" }]
    ]
    const sse = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("")
    return new Response(sse, { headers: { "Content-Type": "text/event-stream" } })
  }) as typeof fetch
}

describe("Claude own key", () => {
  it("recognizes the Anthropic address only", () => {
    expect(isAnthropicUrl("https://api.anthropic.com/v1")).toBe(true)
    expect(isAnthropicUrl("https://api.openai.com/v1")).toBe(false)
    expect(isAnthropicUrl("not a url")).toBe(false)
  })

  it("moves system entries to the top-level system and opens and ends on a user turn", () => {
    const out = toClaudeMessages([
      { role: "system", content: "Prompt" },
      { role: "system", content: "Transcript" },
      { role: "assistant", content: "[Screenshot analysis] code" },
      { role: "user", content: "Question" }
    ])
    expect(out.system.map((b) => b.text)).toEqual(["Prompt", "Transcript"])
    expect(out.system[0].cache_control).toEqual({ type: "ephemeral" })
    expect(out.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"])
  })

  it("keeps live answers at low effort and turns on the refusal fallback where it exists", () => {
    expect(claudeParams("claude-opus-5-5", "answer")).toMatchObject({ output_config: { effort: "low" }, fallbacks: "default" })
    expect(claudeParams("claude-opus-5-5", "vision")).toMatchObject({ output_config: { effort: "medium" } })
    expect(claudeParams("claude-haiku-4-5", "answer")).toEqual({})
  })

  it("streams the answer text", async () => {
    const calls: Call[] = []
    const client = anthropicClient("sk-ant-test", { maxRetries: 0, fetch: fakeAnthropic(calls, { stream: true }) })
    const chunks: string[] = []
    const res = await claudeChat(client, "claude-opus-5-5", [{ role: "system", content: "S" }, { role: "user", content: "Q" }], "answer", (d) => chunks.push(d))
    expect(chunks).toEqual(["Bon", "jour"])
    expect(res.text).toBe("Bonjour")
    expect(calls[0].headers.get("x-api-key")).toBe("sk-ant-test")
    expect(calls[0].body.system).toEqual([{ type: "text", text: "S", cache_control: { type: "ephemeral" } }])
  })

  it("reports a refusal instead of an empty answer", async () => {
    const client = anthropicClient("k", { maxRetries: 0, fetch: fakeAnthropic([], { stopReason: "refusal" }) })
    await expect(claudeChat(client, "claude-opus-5-5", [{ role: "user", content: "Q" }], "answer")).rejects.toThrow(/declined/)
  })

  it("lists models and saves after one check request", async () => {
    const calls: Call[] = []
    const settings = store()
    const service = new OwnKeyService({ settings, box: PLAIN_BOX, fetch: fakeAnthropic(calls) })
    const input = { baseUrl: "https://api.anthropic.com/v1", key: "sk-ant-test" }
    expect(await service.models(input)).toEqual(["claude-opus-5-5", "claude-haiku-5-5"])
    await service.save({ ...input, model: "claude-opus-5-5" })
    expect(calls.at(-1)?.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages(\?|$)/)
    expect(settings.get().ownKey).toEqual({ baseUrl: "https://api.anthropic.com/v1", model: "claude-opus-5-5", key: "sk-ant-test" })
  })

  it("asks for the key before checking an Anthropic model", async () => {
    const service = new OwnKeyService({ settings: store(), box: PLAIN_BOX, fetch: fakeAnthropic([]) })
    await expect(service.save({ baseUrl: "https://api.anthropic.com/v1", key: "", model: "claude-opus-5-5" })).rejects.toThrow(/Anthropic API key/)
  })
})

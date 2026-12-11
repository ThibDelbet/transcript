/**
 * Tiny, safe subset of Markdown for assistant replies: fenced code, inline code, bold, italic,
 * bullet and numbered lists, paragraphs. Input is HTML-escaped first, so model output can never
 * inject markup.
 *
 * Answers are read out loud, so their parts get their own look: a line wholly in italics is a quiet
 * caption (the question as understood), a first line wholly in bold is the lead sentence, and the
 * lines of a paragraph stay one per line, like a teleprompter.
 */

/** Placeholders for code, which no other rule may touch: blocks stand alone, inline code sits in text. */
const BLOCK = "\u0001"
const INLINE = "\u0000"
const BLOCK_ONLY = new RegExp(`^${BLOCK}\\d+${BLOCK}$`)
const BLOCK_SLOT = new RegExp(`${BLOCK}(\\d+)${BLOCK}`, "g")
const INLINE_SLOT = new RegExp(`${INLINE}(\\d+)${INLINE}`, "g")

type RunKind = "p" | "ul" | "ol" | "gist" | "lead"

export function renderMarkdown(source: string): string {
  const blocks: string[] = []
  const inline: string[] = []
  let text = escapeHtml(closeOpenMarkers(source.replace(/\r\n/g, "\n")))

  text = text.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, (_m, code: string) => {
    blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`)
    return `\n\n${BLOCK}${blocks.length - 1}${BLOCK}\n\n`
  })
  text = text.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    inline.push(`<code>${code}</code>`)
    return `${INLINE}${inline.length - 1}${INLINE}`
  })

  text = text
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    // Not "2 * 3 * 4": the text between single stars must not start or end with a space.
    .replace(/(^|[^*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, "$1<em>$2</em>")
    // Not snake_case: underscores count only outside words.
    .replace(/(^|[^\p{L}\p{N}_])_(?!\s)([^_\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu, "$1<em>$2</em>")

  let leadDone = false
  const html = text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (BLOCK_ONLY.test(block)) {
        leadDone = true
        return block
      }
      // A block can mix kinds: "**Answer.**" directly followed by "- point" lines.
      const runs: { kind: RunKind; lines: string[] }[] = []
      for (const line of block.split("\n")) {
        const bullet = line.match(/^\s*[-*•]\s+(.*)$/)
        const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/)
        const content = (bullet?.[1] ?? numbered?.[1] ?? line).trim()
        if (!content) continue
        let kind: RunKind = bullet ? "ul" : numbered ? "ol" : "p"
        if (kind === "p" && isWhole(content, "em")) kind = "gist"
        else if (kind === "p" && !leadDone && isWhole(content, "strong")) kind = "lead"
        if (kind !== "gist") leadDone = true
        const last = runs[runs.length - 1]
        if (last?.kind === kind && kind !== "lead") last.lines.push(content)
        else runs.push({ kind, lines: [content] })
      }
      return runs.map(renderRun).join("")
    })
    .join("")

  return html.replace(BLOCK_SLOT, (_m, i: string) => blocks[Number(i)]).replace(INLINE_SLOT, (_m, i: string) => inline[Number(i)])
}

function renderRun(run: { kind: RunKind; lines: string[] }): string {
  if (run.kind === "ul" || run.kind === "ol") return `<${run.kind}>${run.lines.map((l) => `<li>${l}</li>`).join("")}</${run.kind}>`
  if (run.kind === "gist" || run.kind === "lead") return run.lines.map((l) => `<p class="${run.kind}">${l}</p>`).join("")
  if (run.lines.length === 1) return `<p>${run.lines[0]}</p>`
  return `<p class="lines">${run.lines.map((l) => `<span>${l}</span>`).join("")}</p>`
}

/** The line is that one element and nothing else, give or take closing punctuation: "<strong>Yes.</strong>" */
function isWhole(line: string, tag: "em" | "strong"): boolean {
  const inner = line.match(new RegExp(`^<${tag}>(.*)</${tag}>[.!?…:]?$`))?.[1]
  return inner !== undefined && !inner.includes(`<${tag}>`) && !inner.includes(`</${tag}>`)
}

/**
 * While a reply streams, its last line can stop mid-markup: "**Un Stateless". Close what is open, so
 * the lead shows in bold from its first word and code shows as code before its closing fence arrives.
 */
function closeOpenMarkers(text: string): string {
  if ((text.match(/```/g) ?? []).length % 2 === 1) return `${text}\n\`\`\``
  const lastLine = text.slice(text.lastIndexOf("\n") + 1)
  if ((lastLine.match(/\*\*/g) ?? []).length % 2 === 1 && /\*\*\S/.test(lastLine)) return `${text}**`
  if (/^\s*_(?!\s)[^_]+$/.test(lastLine)) return `${text}_`
  return text
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

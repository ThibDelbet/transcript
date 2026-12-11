import { describe, expect, it } from "vitest"
import { formatDuration, formatWhen, truncate } from "../src/lib/format"
import { renderMarkdown } from "../src/lib/markdown"

describe("formatDuration", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatDuration(5000)).toBe("5s")
    expect(formatDuration(65000)).toBe("1:05")
    expect(formatDuration(3723000)).toBe("1:02:03")
    expect(formatDuration(-1)).toBe("0s")
  })
})

describe("formatWhen", () => {
  it("shows a time for today and a date otherwise", () => {
    const now = new Date(2026, 8, 17, 15, 0).getTime()
    expect(formatWhen(now - 60_000, now)).toMatch(/\d{1,2}:\d{2}/)
    expect(formatWhen(now - 3 * 86_400_000, now)).toMatch(/Sep/)
  })
})

describe("truncate", () => {
  it("adds an ellipsis only when needed", () => {
    expect(truncate("short", 10)).toBe("short")
    expect(truncate("a long sentence here", 8)).toBe("a long…")
  })
})

describe("renderMarkdown", () => {
  it("escapes html from the model", () => {
    expect(renderMarkdown("<img src=x onerror=alert(1)>")).toBe("<p>&lt;img src=x onerror=alert(1)&gt;</p>")
  })
  it("renders a bold lead line directly followed by a list", () => {
    const html = renderMarkdown("**Kafka is a distributed log.**\n- topics and partitions\n- consumers read at their own pace\n\nMore detail here.")
    expect(html).toBe('<p class="lead"><strong>Kafka is a distributed log.</strong></p><ul><li>topics and partitions</li><li>consumers read at their own pace</li></ul><p>More detail here.</p>')
  })
  it("lays out a spoken answer: quiet caption, lead sentence, then one sentence per line", () => {
    const html = renderMarkdown("_Stateless ou Stateful_\n**Un StatelessWidget n'a pas d'état.**\nConcrètement, il est reconstruit par son parent.\nLe Stateful, lui, garde un State.")
    expect(html).toBe(
      '<p class="gist"><em>Stateless ou Stateful</em></p><p class="lead"><strong>Un StatelessWidget n\'a pas d\'état.</strong></p>' +
        '<p class="lines"><span>Concrètement, il est reconstruit par son parent.</span><span>Le Stateful, lui, garde un State.</span></p>'
    )
  })
  it("treats only the first line as the lead, with its punctuation outside the bold", () => {
    expect(renderMarkdown("**Oui**.\n\n**Exemple**")).toBe('<p class="lead"><strong>Oui</strong>.</p><p><strong>Exemple</strong></p>')
    expect(renderMarkdown("Plain first.\n\n**Bold later.**")).toBe("<p>Plain first.</p><p><strong>Bold later.</strong></p>")
    expect(renderMarkdown("**Yes** and more")).toBe("<p><strong>Yes</strong> and more</p>")
  })
  it("reads underscore italics, but not snake_case or multiplication", () => {
    expect(renderMarkdown("an _aside_ here")).toBe("<p>an <em>aside</em> here</p>")
    expect(renderMarkdown("user_id_field and 2 * 3 * 4")).toBe("<p>user_id_field and 2 * 3 * 4</p>")
  })
  it("keeps emphasis markers inside code as they are", () => {
    expect(renderMarkdown("call `my_var_name` and `a*b*c`")).toBe("<p>call <code>my_var_name</code> and <code>a*b*c</code></p>")
    expect(renderMarkdown("**Use this:**\n```dart\nfinal _x = a * b * c;\n```")).toBe('<p class="lead"><strong>Use this:</strong></p><pre><code>final _x = a * b * c;</code></pre>')
  })
  it("closes markup left open by a reply still streaming", () => {
    expect(renderMarkdown("_Stateless ou Stat")).toBe('<p class="gist"><em>Stateless ou Stat</em></p>')
    expect(renderMarkdown("_Topic_\n**Un Stateless")).toBe('<p class="gist"><em>Topic</em></p><p class="lead"><strong>Un Stateless</strong></p>')
    expect(renderMarkdown("**Voici.**\n```dart\nvoid main() {")).toBe('<p class="lead"><strong>Voici.</strong></p><pre><code>void main() {</code></pre>')
    expect(renderMarkdown("**")).toBe("<p>**</p>")
  })
  it("renders numbered lists, also right after a line", () => {
    expect(renderMarkdown("Steps:\n1. measure\n2) fix")).toBe("<p>Steps:</p><ol><li>measure</li><li>fix</li></ol>")
  })
  it("renders bold, inline code, lists and fenced code", () => {
    const html = renderMarkdown("**bold** and `code`\n\n- one\n- two\n\n```js\nlet a = 1 < 2\n```")
    expect(html).toContain("<strong>bold</strong>")
    expect(html).toContain("<code>code</code>")
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>")
    expect(html).toContain("<pre><code>let a = 1 &lt; 2</code></pre>")
  })
})

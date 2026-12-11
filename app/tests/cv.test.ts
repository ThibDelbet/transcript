import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { deflateRawSync } from "node:zlib"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanProfile, docxText, pdfText, PROFILE_INSTRUCTIONS, readCvFile, tidyText, zipEntry } from "../electron/services/cv"
import { ProfileService } from "../electron/services/profile"
import { DEFAULT_PROMPT, DEFAULT_SETTINGS, profileHeadline, profileOf, type ProfileState, type Settings } from "../shared/types"

const dirs: string[] = []
function tmp(name: string, data: string | Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-ai-cv-"))
  dirs.push(dir)
  const file = path.join(dir, name)
  fs.writeFileSync(file, data)
  return file
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

/** A zip archive, as Word writes them: one local header per file, then the central directory. */
function zip(entries: { name: string; data: string; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const raw = Buffer.from(e.data)
    const body = e.deflate ? deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(e.deflate ? 8 : 0, 8)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, body)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(e.deflate ? 8 : 0, 10)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>Jane Doe</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Flutter &amp; Dart </w:t></w:r><w:r><w:t>developer</w:t></w:r></w:p>
<w:p><w:r><w:instrText>HYPERLINK "mailto:jane@example.com"</w:instrText></w:r><w:r><w:t>Paris</w:t><w:tab/><w:t>2019</w:t><w:br/><w:t>Caf&#233; &#x2014; startup</w:t></w:r></w:p>
<w:p><w:del><w:r><w:delText>removed words</w:delText></w:r></w:del></w:p>
</w:body></w:document>`

/** A one-page PDF with a line of Helvetica text per entry, the way any PDF writer lays it out. */
function minimalPdf(lines: string[]): Buffer {
  const content = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${l.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n")
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`
  ]
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, "latin1")
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, "latin1")
}

const CV_LINES = ["Jane Doe", "Senior Flutter developer, 6 years", "Acme (2020-2026): payments app, 2M users", "Skills: Dart, Kotlin, Firebase"]

describe("reading a CV", () => {
  it("reads the text of a PDF", async () => {
    const text = tidyText(await pdfText(minimalPdf(CV_LINES)))
    for (const line of CV_LINES) expect(text).toContain(line)
  })

  it("reads the paragraphs of a Word file, stored or deflated, without field codes or deleted text", () => {
    for (const deflate of [false, true]) {
      const docx = zip([
        { name: "[Content_Types].xml", data: "<Types/>", deflate },
        { name: "word/document.xml", data: DOCUMENT_XML, deflate }
      ])
      const text = tidyText(docxText(docx))
      expect(text).toBe("Jane Doe\nFlutter & Dart developer\nParis 2019\nCafé — startup")
    }
  })

  it("finds one file in a zip and nothing in what isn't one", () => {
    const archive = zip([{ name: "a.txt", data: "first" }, { name: "b.txt", data: "second", deflate: true }])
    expect(zipEntry(archive, "b.txt")?.toString()).toBe("second")
    expect(zipEntry(archive, "c.txt")).toBeNull()
    expect(zipEntry(Buffer.from("not a zip at all, just some text"), "a.txt")).toBeNull()
    expect(() => docxText(Buffer.from("not a zip at all, just some text"))).toThrow(/Word/)
  })

  it("reads text and Markdown files, and tidies them", async () => {
    const md = tmp("cv.md", "# Jane Doe\r\n\r\n\r\n\r\nSenior Flutter  developer\t\tin Paris, six years\u0007\n")
    expect(await readCvFile(md)).toBe("# Jane Doe\n\nSenior Flutter developer in Paris, six years")
    expect(await readCvFile(tmp("cv.TXT", CV_LINES.join("\n")))).toBe(CV_LINES.join("\n"))
  })

  it("reads a PDF file", async () => {
    expect(await readCvFile(tmp("CV Jane.pdf", minimalPdf(CV_LINES)))).toContain("Acme (2020-2026)")
  })

  it("says what is wrong with a file it can't use", async () => {
    await expect(readCvFile(tmp("cv.pages", "whatever"))).rejects.toThrow(/PDF/)
    await expect(readCvFile(tmp("cv.txt", "Jane"))).rejects.toThrow(/text/)
    await expect(readCvFile(tmp("scan.pdf", minimalPdf([])))).rejects.toThrow(/scan/)
  })
})

describe("the profile", () => {
  it("takes the model's profile without a code fence, and refuses a reply too short to be one", () => {
    const profile = "# Jane Doe · Flutter developer\n\nSix years of Flutter, payments at Acme for 2M users, Firebase and Kotlin."
    expect(cleanProfile("```markdown\n" + profile + "\n```")).toBe(profile)
    expect(cleanProfile(profile)).toBe(profile)
    expect(cleanProfile("Sorry, I can't.")).toBeNull()
  })

  it("shows the first line as its title", () => {
    expect(profileHeadline("# Jane Doe · Flutter developer\n\n## Summary")).toBe("Jane Doe · Flutter developer")
    expect(profileHeadline("\n\n**Jane Doe**, developer")).toBe("Jane Doe, developer")
    expect(profileHeadline("")).toBe("")
    const long = profileHeadline("x".repeat(200))
    expect(long.length).toBe(90)
    expect(long.endsWith("…")).toBe(true)
  })
})

function settingsStore(opts: { key?: boolean; prompts?: Settings["prompts"]; active?: string } = {}) {
  let data: Settings = {
    ...DEFAULT_SETTINGS,
    prompts: opts.prompts ?? [{ ...DEFAULT_PROMPT, notes: "" }],
    activePromptId: opts.active ?? DEFAULT_PROMPT.id,
    ownKey: opts.key === false ? null : { baseUrl: "https://api.anthropic.com/v1", model: "claude-opus-5-5", key: "sealed" }
  }
  return {
    get: () => data,
    update: (patch: Partial<Settings>) => (data = { ...data, ...patch })
  }
}

const logger = { info: () => {}, warn: () => {} }
const WRITTEN = "# Jane Doe · Senior Flutter developer\n\n## Experience\n- Acme (2020-2026): payments app for 2M users, in Dart and Kotlin."

describe("ProfileService", () => {
  it("has the AI write the profile from the CV, and the answers use it", async () => {
    const settings = settingsStore()
    const chat = vi.fn(async () => ({ text: "```md\n" + WRITTEN + "\n```", tokens: 900 }))
    const service = new ProfileService({ settings, llm: { chat }, logger })
    const states: ProfileState["status"][] = []
    service.on("state", (s: ProfileState) => states.push(s.status))

    const result = await service.importCv(tmp("cv.txt", CV_LINES.join("\n")))

    expect(result).toEqual({ status: "done", file: "cv.txt", rewritten: true })
    expect(states).toEqual(["reading", "writing", "done"])
    expect(profileOf(settings.get())).toBe(WRITTEN)
    const [messages, onChunk, task] = chat.mock.calls[0] as unknown as [{ role: string; content: string }[], unknown, string]
    expect(messages[0]).toEqual({ role: "system", content: PROFILE_INSTRUCTIONS })
    expect(messages[1].content).toContain("Acme (2020-2026): payments app, 2M users")
    expect(onChunk).toBeUndefined()
    expect(task).toBe("report")
  })

  it("uses the CV's text as is without an API key, or when the AI fails", async () => {
    const cv = CV_LINES.join("\n")
    const noKey = settingsStore({ key: false })
    const chat = vi.fn(async () => ({ text: WRITTEN, tokens: 1 }))
    expect(await new ProfileService({ settings: noKey, llm: { chat }, logger }).importCv(tmp("cv.txt", cv))).toMatchObject({ status: "done", rewritten: false })
    expect(chat).not.toHaveBeenCalled()
    expect(profileOf(noKey.get())).toBe(cv)

    const failing = settingsStore()
    const broken = vi.fn(async () => {
      throw new Error("api.anthropic.com rejected the API key")
    })
    expect(await new ProfileService({ settings: failing, llm: { chat: broken }, logger }).importCv(tmp("cv.txt", cv))).toMatchObject({ status: "done", rewritten: false })
    expect(profileOf(failing.get())).toBe(cv)
  })

  it("fills the prompt in use, and leaves the profile alone when the file can't be read", async () => {
    const other = { id: "other", title: "Other", content: "Answer briefly.", notes: "" }
    const settings = settingsStore({ prompts: [{ ...DEFAULT_PROMPT, notes: "Kept" }, other], active: "other" })
    const service = new ProfileService({ settings, llm: { chat: async () => ({ text: WRITTEN, tokens: 1 }) }, logger })
    await service.importCv(tmp("cv.md", CV_LINES.join("\n")))
    expect(settings.get().prompts.map((p) => p.notes)).toEqual(["Kept", WRITTEN])

    const failed = await service.importCv(tmp("cv.odt", "whatever"))
    expect(failed.status).toBe("error")
    expect(failed.error).toMatch(/PDF/)
    expect(profileOf(settings.get())).toBe(WRITTEN)

    service.save("  Edited by hand  ")
    expect(profileOf(settings.get())).toBe("Edited by hand")
    service.clear()
    expect(profileOf(settings.get())).toBe("")
    expect(service.state()).toEqual({ status: "idle" })
  })
})

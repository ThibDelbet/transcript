import fs from "node:fs/promises"
import path from "node:path"
import { inflateRawSync } from "node:zlib"
import { t } from "../../shared/i18n"

/**
 * Reading a CV: PDF, Word (.docx), plain text or Markdown, down to its text. ProfileService turns that text into
 * the profile every answer draws on.
 */

/** The file types the CV picker offers. */
export const CV_EXTENSIONS = ["pdf", "docx", "txt", "md"]
/** A longer CV is cut: the profile goes with every request. */
export const MAX_CV_CHARS = 30_000
const MAX_FILE_BYTES = 25 * 1024 * 1024

/** The text of a CV file, tidied. Throws a message for the user when there is no usable text. */
export async function readCvFile(file: string): Promise<string> {
  const ext = path.extname(file).slice(1).toLowerCase()
  if (!CV_EXTENSIONS.includes(ext)) throw new Error(t("Pick a PDF, a Word file (.docx) or a text file."))
  if ((await fs.stat(file)).size > MAX_FILE_BYTES) throw new Error(t("This file is too large for a CV."))
  const data = await fs.readFile(file)
  const text = tidyText(ext === "pdf" ? await pdfText(data) : ext === "docx" ? docxText(data) : data.toString("utf8"))
  if (text.length < 40) {
    throw new Error(
      ext === "pdf" ? t("No text found in this PDF, it may be a scan. Export your CV as a PDF with text, or as a Word file.") : t("This file has almost no text.")
    )
  }
  return text.slice(0, MAX_CV_CHARS)
}

/** The text of a PDF, page after page (PDF.js, through unpdf). */
export async function pdfText(data: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf")
  const pdf = await getDocumentProxy(new Uint8Array(data))
  try {
    const { text } = await extractText(pdf, { mergePages: false })
    return text.join("\n\n")
  } finally {
    void pdf.loadingTask.destroy()
  }
}

/** The text of a Word .docx: the paragraphs of word/document.xml, inside its zip. */
export function docxText(data: Buffer): string {
  const xml = zipEntry(data, "word/document.xml")
  if (!xml) throw new Error(t("This Word file could not be read. Save it again as .docx, or export it as PDF."))
  return decodeXmlEntities(
    xml
      .toString("utf8")
      // Line breaks are tags in Word's XML: raw ones are only layout between tags, from some writers.
      .replace(/[\r\n]+/g, "")
      // Field codes (a link's target) and deleted text are not part of what the page shows.
      .replace(/<w:(instrText|delText)\b[^>]*>[\s\S]*?<\/w:\1>/g, "")
      .replace(/<w:tab\b[^>]*\/>/g, "\t")
      .replace(/<w:(br|cr)\b[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tc>/g, "\t")
      .replace(/<[^>]+>/g, "")
  )
}

/** One file out of a zip archive, stored or deflated (all a .docx uses), or null. */
export function zipEntry(zip: Buffer, name: string): Buffer | null {
  // The end-of-central-directory record sits in the last 22 bytes, plus a comment of up to 64 KB.
  let end = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) return null
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  for (let n = 0; n < count && at + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) return null
    const method = zip.readUInt16LE(at + 10)
    // Sizes come from the central directory: a local header may leave them to a trailing descriptor.
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const local = zip.readUInt32LE(at + 42)
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) return null
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const body = zip.subarray(start, start + size)
      if (method === 0) return Buffer.from(body)
      if (method === 8) return inflateRawSync(body)
      return null
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return null
}

function decodeXmlEntities(text: string): string {
  const named: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return named[code.toLowerCase()] ?? whole
    const point = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
    return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole
  })
}

/** Plain, compact text: Unix line ends, no control characters, single spaces, at most one empty line in a row. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** What the model is asked to do with a CV's text. Its first line becomes the profile's title in the panel. */
export const PROFILE_INSTRUCTIONS = `You turn a CV into the profile an interview assistant reads before it answers questions as this person.
- Write in the language of the CV, in Markdown.
- First line: "# ", the person's full name, " · ", their current or target job title.
- Then short sections, in this order, leaving out any the CV says nothing about: summary (two sentences), experience (for each job: company, role, dates, then its projects, technologies and results, with every number the CV gives), skills (grouped by area), projects, education, languages, certifications.
- Keep every concrete fact that could help answer an interview question. Never add anything the CV doesn't say.
- Leave out contact details: email, phone number, address, links.
- At most 600 words. Reply with the profile only.`

/** The model's profile without a code fence around it, or null when the reply is too short to be one. */
export function cleanProfile(reply: string): string | null {
  const text = reply
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n/i, "")
    .replace(/\n```\s*$/, "")
    .trim()
  return text.length >= 80 ? text : null
}

// Builds the app, launches Electron in smoke mode and prints its report.
//   node scripts/smoke.mjs            windows only
//   node scripts/smoke.mjs chat       + one LLM round-trip with the configured API key
//   node scripts/smoke.mjs listen     + real microphone and system-audio sessions (opens the mic!)
// The other modes are listed at the top of electron/smoke.ts.
// TAI_SMOKE_EXE=<path> runs a packaged app instead (release/win-unpacked/Transcript AI.exe, for one), without building.
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const require = createRequire(import.meta.url)
const packaged = process.env.TAI_SMOKE_EXE ? path.resolve(root, process.env.TAI_SMOKE_EXE) : null

if (!packaged) {
  const build = spawnSync("npx", ["vite", "build"], { cwd: root, stdio: "inherit", shell: true })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const env = { ...process.env, TAI_SMOKE: process.argv[2] || "1", ELECTRON_ENABLE_LOGGING: "1" }
// Started from an Electron host (VS Code extensions, for one), this makes Electron run as plain Node.
delete env.ELECTRON_RUN_AS_NODE
// TAI_SMOKE_TIMEOUT (ms) gives slow machines longer, a CI runner fetching models for one.
const [bin, args] = packaged ? [packaged, []] : [require("electron"), ["."]]
const run = spawnSync(bin, args, { cwd: root, encoding: "utf8", env, timeout: Number(process.env.TAI_SMOKE_TIMEOUT || 120000) })
const out = `${run.stdout ?? ""}\n${run.stderr ?? ""}`
const line = out.split("\n").find((l) => l.includes("SMOKE_REPORT"))
if (!line) {
  console.error(out)
  const reason = run.error ? `smoke: ${run.error.message}` : "smoke: no report produced"
  console.error(reason)
  annotate(`${reason}\n${out.slice(-3000)}`)
  process.exit(1)
}
const report = JSON.parse(line.slice(line.indexOf("{")))
console.log(JSON.stringify(report, null, 2))
if (!report.ok) annotate(JSON.stringify(report).slice(0, 6000))
process.exit(report.ok ? 0 : 1)

/** On GitHub Actions, a failure also shows on the run's page, as an annotation. */
function annotate(text) {
  if (process.env.GITHUB_ACTIONS !== "true") return
  const escaped = text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")
  console.log(`::error title=Smoke test ${process.argv[2] || "windows"} failed::${escaped}`)
}

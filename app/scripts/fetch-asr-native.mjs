// Downloads the transcribe.cpp native library (on-device speech recognition) for every
// platform into vendor/transcribe/<os>-<arch>. Run once after cloning: npm run fetch:asr
// On Windows, it also copies the Visual C++ runtime next to the Windows library (see copyVcRuntime).
import { execFileSync, execSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const VERSION = "0.2.4"
const TARGETS = {
  "win-x64": "windows-x86_64-cpu-vulkan",
  "mac-arm64": "macos-arm64-metal",
  "mac-x64": "macos-x86_64-cpu",
  "linux-x64": "linux-x86_64-cpu-vulkan"
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
for (const [dir, asset] of Object.entries(TARGETS)) {
  const dest = path.join(root, "vendor", "transcribe", dir)
  if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) {
    console.log(`${dir}: present`)
    continue
  }
  const url = `https://github.com/handy-computer/transcribe.cpp/releases/download/v${VERSION}/transcribe-native-${VERSION}-${asset}.tar.gz`
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "transcribe-"))
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  fs.writeFileSync(path.join(tmp, "a.tgz"), Buffer.from(await res.arrayBuffer()))
  execSync(`tar xzf a.tgz`, { cwd: tmp })
  const inner = fs.readdirSync(tmp).find((n) => n !== "a.tgz")
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  // A copy, not a rename: the temp folder may be on another drive (GitHub's Windows machines).
  fs.cpSync(path.join(tmp, inner), dest, { recursive: true, verbatimSymlinks: true })
  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`${dir}: ${asset} ${VERSION}`)
}

// transcribe.dll and ggml*.dll need the Visual C++ runtime, which a fresh Windows may not have. On a Windows machine,
// a copy goes next to them, and the Windows build installs it next to Transcript AI.exe (package.json, extraFiles),
// where Windows looks first. The copy comes from Visual Studio's redistributable files, else from the installed runtime.
const VC_RUNTIME = ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]
if (process.platform === "win32") copyVcRuntime(path.join(root, "vendor", "transcribe", "win-x64"))

function copyVcRuntime(dest) {
  const from = vcRuntimeDirs().find((dir) => VC_RUNTIME.every((f) => fs.existsSync(path.join(dir, f))))
  if (!from) {
    console.warn("win-x64: Visual C++ runtime not found. A Windows build made here needs the Microsoft Visual C++ Redistributable (x64) on the PC that runs it.")
    return
  }
  for (const f of VC_RUNTIME) fs.copyFileSync(path.join(from, f), path.join(dest, f))
  console.log(`win-x64: Visual C++ runtime from ${from}`)
}

function vcRuntimeDirs() {
  const dirs = []
  const vswhere = path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe")
  if (fs.existsSync(vswhere)) {
    const vs = execFileSync(vswhere, ["-latest", "-products", "*", "-property", "installationPath"], { encoding: "utf8" }).trim()
    const redist = path.join(vs, "VC", "Redist", "MSVC")
    if (vs && fs.existsSync(redist)) {
      // Newest first: 14.44.35112 before 14.29.30133.
      for (const version of fs.readdirSync(redist).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
        const x64 = path.join(redist, version, "x64")
        const crt = fs.existsSync(x64) ? fs.readdirSync(x64).find((n) => /^Microsoft\.VC\d+\.CRT$/i.test(n)) : undefined
        if (crt) dirs.push(path.join(x64, crt))
      }
    }
  }
  dirs.push(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32"))
  return dirs
}

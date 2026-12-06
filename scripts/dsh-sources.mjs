import { createHash } from "node:crypto"
import { applyPatch, parsePatch } from "diff"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))

export function dshSources(projectRoot = root) {
  const directory = path.join(projectRoot, "vendor")
  const { archive: name, sha256: digest, sources } = JSON.parse(readFileSync(path.join(directory, "dsh-source.json"), "utf8"))
  const archive = path.join(directory, name)
  if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== digest) throw Error("DSH source archive checksum mismatch")
  const cache = path.join(projectRoot, "node_modules/.cache/ineffable-dsh")
  const patches = ["trajectory-status.patch", "sidebar-panel-actions.patch", "sidebar-directory-actions.patch", "react-inert.patch"]
    .map(name => readFileSync(path.join(directory, name), "utf8"))
  const dest = path.join(cache, createHash("sha256").update(digest).update(patches.join("\n")).digest("hex"))
  if (!existsSync(dest)) {
    mkdirSync(cache, { recursive: true })
    const temp = mkdtempSync(path.join(cache, "extract-"))
    try {
      execFileSync("tar", ["-xzf", archive, "-C", temp], { env: { ...process.env, LC_ALL: "C" } })
      for (const change of patches.flatMap(patch => parsePatch(patch))) {
        const file = path.join(temp, change.oldFileName)
        const result = applyPatch(readFileSync(file, "utf8"), change)
        if (result === false) throw Error("DSH patch no longer applies to " + change.oldFileName)
        writeFileSync(file, result)
      }
      try { renameSync(temp, dest) } catch (error) { if (!["ENOTEMPTY", "EEXIST"].includes(error.code) || !existsSync(dest)) throw error }
    } finally { rmSync(temp, { recursive: true, force: true }) }
  }
  return Object.fromEntries(Object.entries(sources).map(([pkg, dir]) => [pkg, path.join(dest, dir)]))
}

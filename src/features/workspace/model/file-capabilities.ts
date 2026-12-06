import type { WorkspaceObject } from "@/features/workspace/api/workspace-api"
import { languageForPath } from "@/app/dsh/document-primitives.js"

const inlineTextLimit = 1024 * 1024
const sourceMimeTypes = new Set([
  "application/octet-stream",
  "application/typescript",
  "application/x-typescript",
  "application/x-rust",
  "application/toml",
  "application/sql",
  "application/x-sh",
])

/** Match Gateway text-write MIME types; write permission is checked separately. */
export function workspaceFileCapabilities(object: Pick<WorkspaceObject, "kind" | "mime_type">) {
  const mime = object.mime_type?.trim().toLowerCase()
  const text = !mime || mime.startsWith("text/") || ["application/json", "application/xml", "application/javascript", "application/x-yaml", "application/yaml"].includes(mime)
  return { download: object.kind === "file", duplicate: object.kind === "folder" || text, text: object.kind === "file" && text }
}

/** The version content endpoint verifies UTF-8. Extension hints only widen preview eligibility. */
export function canPreviewWorkspaceText(
  object: Pick<WorkspaceObject, "kind" | "mime_type" | "name">,
  sizeBytes: number,
) {
  if (object.kind !== "file" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > inlineTextLimit) return false
  const mime = object.mime_type?.split(";")[0]?.trim().toLowerCase() ?? ""
  if (workspaceFileCapabilities({ kind: object.kind, mime_type: mime }).text) return true
  if (!languageForPath(object.name)) return false
  // Uploaded TypeScript and MPEG transport streams can both have a .ts suffix.
  return sourceMimeTypes.has(mime) || (mime === "video/mp2t" && /\.ts$/i.test(object.name))
}

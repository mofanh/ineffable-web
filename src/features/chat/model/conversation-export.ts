import { getConversationMessages, type ConversationMessageRecord } from "@/lib/api/api-client"
import { requestApi, parseApiRequestError } from "@/lib/api/base-client"
import { imageReferences } from "@/lib/image-reference"
import { isWorkspaceResourceId, referenceUri, splitFileReferences, type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { committedWorkspaceChanges } from "./workspace-mutations"
import { downloadBlob } from "@/features/workspace/model/download"

const archiveMaxBytes = 96 * 1024 * 1024
const transcriptMaxBytes = 24 * 1024 * 1024
const encoder = new TextEncoder()
type ExportScope = { accessToken: string; session: string; conversation: string; signal: AbortSignal }

export async function readConversationExport(scope: ExportScope, tooLarge: string) {
  const pages: ConversationMessageRecord[][] = []
  const cursors = new Set<string>()
  let bytes = 0
  let before: string | null = null
  for (;;) {
    const page = await getConversationMessages(scope.accessToken, scope.conversation, {
      limit: 24, before, signal: scope.signal, expectedSessionId: scope.session,
    })
    bytes += encoder.encode(JSON.stringify(page.messages)).length
    if (bytes > transcriptMaxBytes) throw new Error(tooLarge)
    pages.push(page.messages)
    if (!page.page?.has_older) break
    const cursor = page.page.before
    if (!cursor || cursors.has(cursor)) throw new Error("Conversation history cursor did not advance")
    cursors.add(cursor)
    before = cursor
  }
  const seen = new Set<string>()
  return pages.reverse().flat().filter(message => {
    if (seen.has(message.id)) return false
    seen.add(message.id)
    return true
  })
}

export function conversationMarkdown(title: string, messages: ConversationMessageRecord[], roles: { user: string; assistant: string }) {
  const sections = messages.filter(row => (row.role === "user" || row.role === "assistant")
      && row.message_type !== "reasoning" && row.content.trim().length > 0)
    .map(row => `## ${row.role === "user" ? roles.user : roles.assistant}\n\n${row.content}\n`)
  return `# ${title.replace(/[\r\n]+/g, " ")}\n\n${sections.join("\n")}`
}

function referencedFiles(messages: ConversationMessageRecord[]) {
  const files = new Map<string, WorkspaceFileReference>()
  const add = (file: WorkspaceFileReference) => {
    if (![file.workspaceId, file.objectId, file.versionId].every(isWorkspaceResourceId)) return
    const uri = referenceUri(file)
    if (!files.has(uri)) files.set(uri, file)
  }
  for (const row of messages) {
    if (row.role === "user") {
      for (const ref of splitFileReferences(row.content).references) add(ref)
    }
    for (const image of imageReferences(row.metadata_json?.images)) {
      const ext = image.mime_type === "image/jpeg" ? "jpg" : image.mime_type === "image/webp" ? "webp" : "png"
      add({ workspaceId: image.workspace_id, objectId: image.object_id, versionId: image.version_id, label: `image.${ext}` })
    }
    for (const change of committedWorkspaceChanges(row.metadata_json)) {
      if (change.versionId) add({ ...change, label: change.path.split("/").at(-1) ?? "file", versionId: change.versionId })
    }
  }
  return files
}

async function boundedResponse(response: Response, budget: number, message: string) {
  const length = Number(response.headers.get("content-length"))
  if (Number.isFinite(length) && length > budget) {
    await response.body?.cancel()
    throw new Error(message)
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Missing file response body")
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const current = await reader.read()
      if (current.done) break
      size += current.value.length
      if (size > budget) {
        await reader.cancel()
        throw new Error(message)
      }
      chunks.push(current.value)
    }
  } finally { reader.releaseLock() }
  const content = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { content.set(chunk, offset); offset += chunk.length }
  return content
}

function archiveName(label: string) {
  return label.replace(/[^\p{L}\p{N}_. -]/gu, "_").replace(/^\.+/, "").slice(0, 120) || "file"
}

export async function conversationArchive(scope: ExportScope, markdown: string, messages: ConversationMessageRecord[], tooLarge: string) {
  const { zipSync } = await import("fflate")
  const files: Record<string, Uint8Array> = Object.create(null)
  files["transcript.json"] = encoder.encode(JSON.stringify({ conversation_id: scope.conversation, messages }, null, 2))
  const missing: { reference: string; status: number }[] = []
  let bytes = files["transcript.json"].length
  for (const [reference, file] of referencedFiles(messages)) {
    const response = await requestApi(`/gateway/v1/workspace-object-versions/${encodeURIComponent(file.versionId)}/raw`, {
      accessToken: scope.accessToken, expectedSessionId: scope.session, workspaceId: file.workspaceId, signal: scope.signal,
    })
    if ([403, 404, 410].includes(response.status)) {
      missing.push({ reference, status: response.status })
      await response.body?.cancel()
      continue
    }
    if (!response.ok) throw await parseApiRequestError(response)
    const name = `attachments/${file.versionId}/${archiveName(file.label)}`
    const data = await boundedResponse(response, archiveMaxBytes - bytes, tooLarge)
    files[name] = data
    bytes += data.length
    markdown = markdown.replaceAll(reference, name.split("/").map(encodeURIComponent).join("/"))
  }
  files["conversation.md"] = encoder.encode(markdown)
  if (missing.length) files["unavailable-attachments.json"] = encoder.encode(JSON.stringify(missing, null, 2))
  if (Object.values(files).reduce((sum, file) => sum + file.length, 0) > archiveMaxBytes) throw new Error(tooLarge)
  return { archive: new Blob([zipSync(files, { level: 0 }).slice()], { type: "application/zip" }), missing: missing.length }
}

export function saveConversationArchive(blob: Blob, title: string) {
  downloadBlob(`${archiveName(title)}.zip`, blob)
}

import { createSandboxFileExecutionRequest, getSandboxExecutionSession } from "@/lib/api/api-client"
import { createApiError } from "@/lib/api/base-client"
import { i18n } from "@/lib/i18n/i18n"

type DirectoryEntry = { name: string; path: string; is_dir: boolean; size_bytes: number }
type ReadCursor = { offset: number; line_byte_offset?: number }
export type MachineFileOperation =
  | { operation: "list_dir"; path: string; limit: number; cursor?: string }
  | ({ operation: "read_file"; path: string; limit: number } & ReadCursor)
export type MachineFilePage =
  | { kind: "list_dir"; entries: DirectoryEntry[]; next_cursor?: string }
  | { kind: "read_file"; content: string; startLine: number; next?: ReadCursor }
  | { kind: "pending"; handle: string }

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null
const invalid = () => createApiError(i18n.t("workbench.invalidResult"))
function decode(value: unknown, operation: MachineFileOperation): MachineFilePage {
  if (!record(value) || value.kind !== operation.operation) throw invalid()
  if (value.kind === "list_dir" && Array.isArray(value.entries) && value.entries.length <= 100 &&
      value.entries.every(row => record(row) && typeof row.path === "string" && typeof row.name === "string" && typeof row.is_dir === "boolean") &&
      (value.next_cursor == null || typeof value.next_cursor === "string")) {
    return { kind: "list_dir", entries: value.entries as DirectoryEntry[], next_cursor: value.next_cursor || undefined }
  }
  if (operation.operation === "read_file" && value.kind === "read_file" && typeof value.content === "string" &&
      new TextEncoder().encode(value.content).byteLength <= 1024 * 1024) {
    const page = { kind: "read_file" as const, content: value.content, startLine: operation.offset }
    const m = value.metadata
    if (!record(m) || m.truncated !== true) return page
    const lineTruncated = m.line_truncated === true
    const offset = lineTruncated ? m.end_line : m.next_offset
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < operation.offset) throw invalid()
    if (!lineTruncated) {
      if (offset === operation.offset) throw invalid()
      return { ...page, next: { offset } }
    }
    // The file window ends inside a line. Continue from its last source line and byte cursor.
    const byteOffset = m.next_line_byte_offset
    const previousByte = offset === operation.offset ? operation.line_byte_offset ?? 0 : 0
    if (typeof byteOffset !== "number" || !Number.isSafeInteger(byteOffset) || byteOffset <= previousByte) throw invalid()
    return { ...page, next: { offset, line_byte_offset: byteOffset } }
  }
  throw invalid()
}

export function waitForSandboxPoll(signal: AbortSignal, ms: number) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const cancel = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve() }, ms)
    signal.addEventListener("abort", cancel, { once: true })
  })
}

// A read has one Gateway execution identity. Resuming observation never submits it again.
export async function readMachinePage(token: string, environment: string, operation: MachineFileOperation, signal: AbortSignal, handle?: string): Promise<MachineFilePage> {
  signal.throwIfAborted()
  if (!handle) {
    const accepted = await createSandboxFileExecutionRequest(token, null, { environment_id: environment, operation }, signal)
    if (accepted.environment_id !== environment || !accepted.execution_session_id) throw invalid()
    handle = accepted.execution_session_id
  }
  for (let poll = 0; poll < 18; poll++) {
    signal.throwIfAborted()
    const session = await getSandboxExecutionSession(token, null, handle, signal)
    if (session.execution_session_id !== handle || session.environment_id !== environment) throw invalid()
    if (session.status === "completed") return decode(session.metadata_json?.result, operation)
    if (session.status === "failed" || session.status === "interrupted") throw createApiError(session.failure_reason || i18n.t("common.loadFailed"))
    if (session.status === "recoverable_disconnected") break
    await waitForSandboxPoll(signal, Math.min(1000, 100 * (poll + 1)))
  }
  return { kind: "pending", handle }
}

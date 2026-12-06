import { normalizeAppError } from "@/lib/app/api-errors"
import type { DocumentEditors } from "../model/document-editors"
import { getWorkspaceAccess } from "./workspace-lifecycle"
import { statWorkspaceObject } from "./workspace-api"

export function deniedWorkspaceRead(error: unknown) {
  return [401, 403, 404, 410].includes(normalizeAppError(error).status ?? 0)
}

export async function confirmWorkspaceAccess(book: DocumentEditors, token: string, workspace: string, signal: AbortSignal) {
  try { await getWorkspaceAccess(token, workspace, signal) }
  catch (cause) { if (!signal.aborted && deniedWorkspaceRead(cause)) book.restrictResource(workspace) }
}

export async function confirmWorkspaceRestriction(
  book: DocumentEditors, token: string, workspace: string, object: string,
  version: string | undefined, status: number, signal: AbortSignal,
) {
  if (signal.aborted) return
  book.restrictResource(workspace, object, version)
  if (version) {
    if (status === 410) return
    try { await statWorkspaceObject(token, object, { workspaceId: workspace, signal }); return }
    catch (cause) {
      if (signal.aborted || !deniedWorkspaceRead(cause)) return
      book.restrictResource(workspace, object)
    }
  }
  await confirmWorkspaceAccess(book, token, workspace, signal)
}

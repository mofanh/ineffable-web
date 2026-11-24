import { objectValue, stringValue } from "./chat-parsing.ts"

export type CommittedWorkspaceChange = {
  workspaceId: string
  objectId: string
  path: string
  versionId: string | null
  action: "write_file" | "create_folder" | "rename_move" | "delete"
  writeBase: { kind: "created" } | { kind: "version"; versionId: string } | null
}

export function committedWorkspaceChanges(metadata?: Record<string, unknown> | null): CommittedWorkspaceChange[] {
  if (metadata?.settlement_status !== "succeeded" || !Array.isArray(metadata.workspace_changes)) return []
  const changes: CommittedWorkspaceChange[] = []
  for (const raw of metadata.workspace_changes) {
    const row = objectValue(raw)
    const workspaceId = stringValue(row?.workspace_id)
    const objectId = stringValue(row?.object_id)
    const action = row?.action
    if (!workspaceId || !objectId || (action !== "write_file" && action !== "create_folder" && action !== "rename_move" && action !== "delete")) continue
    const base = objectValue(row?.write_base)
    const previous = stringValue(base?.version_id)
    const versionId = stringValue(row?.version_id) || null
    let writeBase: CommittedWorkspaceChange["writeBase"] = null
    if (action === "write_file" && versionId) {
      if (base?.kind === "created") writeBase = { kind: "created" }
      if (base?.kind === "version" && previous && previous !== versionId) writeBase = { kind: "version", versionId: previous }
    }
    changes.push({ workspaceId, objectId, action, path: stringValue(row?.path), versionId, writeBase })
  }
  return changes
}

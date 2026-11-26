import { useCallback, useMemo, useState } from "react"
import { DockActions, type ResourceActions } from "../src/app/dsh/resource-actions"
import type { FileTarget } from "../src/app/dsh/resource-address"
import { DocumentScope } from "../src/features/workspace/model/document-editors"
import { LiveWorkspaceObjectEditor } from "../src/pages/workspace-object-editor-page"

export function useFixtureDocument(workspace: string, first: string) {
  const [object, select] = useState<string | undefined>(first)
  const openResource = useCallback((target: FileTarget) => {
    if (target.kind === "document" && target.workspace === workspace) select(target.object)
    if (target.kind === "workspace" && target.workspace === workspace) select(undefined)
  }, [workspace])
  const actions = useMemo<ResourceActions>(() => ({ openResource, compare: () => {} }), [openResource])
  const directory = useMemo(() => new URLSearchParams(), [])
  const editor = <DockActions.Provider value={actions}>
    <DocumentScope.Provider value="fixture">
      <LiveWorkspaceObjectEditor tabId="fixture-tab" workspaceId={workspace} objectId={object} directoryParams={directory} />
    </DocumentScope.Provider>
  </DockActions.Provider>
  return { editor, object, select }
}

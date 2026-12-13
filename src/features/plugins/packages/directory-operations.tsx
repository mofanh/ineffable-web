import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { Folder } from "lucide-react"
import { ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { listWorkspaceDirectory, listWorkspaces } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { useApiResource } from "@/lib/app/use-api-resource"
import { useActionScope } from "@/lib/app/use-action-scope"
import { directoryOperations, packageUrl, type Installation, type Session } from "./api"
import { ReceiptResult, type usePackageOperations, type useReceiptHistory } from "./operations"

type Props = {
  installation: Installation
  session: Session
  operations: ReturnType<typeof usePackageOperations>
  history: ReturnType<typeof useReceiptHistory>
}

// Directory selection is private to this page. It never changes the workspace
// of a conversation and neither the selection nor the result enters the iframe.
export function DirectoryOperations(props: Props) {
  const { t } = useTranslation()
  const { session: { accessToken }, operations } = props
  const [workspace, setWorkspace] = useState("")
  const spaces = useApiResource({ load: useCallback(() => listWorkspaces(accessToken), [accessToken]) })
  const choices = spaces.error ? [] : spaces.data?.workspaces ?? []
  const selected = choices.some(space => space.id === workspace) ? workspace : ""
  return <FormSection title={t("packages.onlineDirectory")}>
    <div className="flex items-end gap-2">
      <FormField label={t("packages.workspace")} className="min-w-0">
        <FormControl>
          <select data-package-workspace value={selected} disabled={operations.blocked || !choices.length || spaces.isRefreshing}
            className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm max-md:h-11 max-md:text-base"
            onChange={event => setWorkspace(event.target.value)}>
            <option value="">{t(spaces.isLoading ? "common.loading" : !choices.length ? "packages.noSpaces" : "packages.chooseSpace")}</option>
            {choices.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
          </select>
        </FormControl>
      </FormField>
      <Button type="button" size="sm" variant="outline" disabled={operations.blocked || spaces.isLoading || spaces.isRefreshing}
        onClick={() => { setWorkspace(""); void spaces.reload() }}>{t("common.refresh")}</Button>
    </div>
    <ErrorState error={spaces.error} onRetry={spaces.reload} />
    {selected && <DirectoryBrowser key={selected} {...props} workspace={selected} />}
  </FormSection>
}

function DirectoryBrowser(props: Props & { workspace: string }) {
  const [path, setPath] = useState("")
  const [cursors, setCursors] = useState<string[]>([])
  function navigate(to: string) {
    setPath(to)
    setCursors([])
  }
  // Remount the uncached read when changing scope. A delayed page can never
  // populate another folder or enable its action buttons.
  return <DirectoryPage key={JSON.stringify([path, cursors.at(-1)])}
    {...props} path={path} navigate={navigate} cursors={cursors} paginate={setCursors} />
}

function DirectoryPage({
  installation, operations, session, workspace, path, cursors, navigate, paginate, history,
}: Props & {
  workspace: string
  path: string
  cursors: string[]
  navigate: (path: string) => void
  paginate: (cursors: string[]) => void
}) {
  const { t } = useTranslation()
  const { accessToken, expectedSessionId } = session
  const { manifest, revision, binding } = installation
  const cursor = cursors.at(-1)
  const scope = useActionScope(JSON.stringify([workspace, path, cursor, binding, revision]))
  const [completed, setCompleted] = useState<{ id: string; action: string }>()
  const listing = useApiResource({
    load: useCallback(async () => {
      const page = await listWorkspaceDirectory(accessToken, workspace, path, cursor)
      if (page.workspace_id !== workspace) throw new TypeError()
      return page
    }, [accessToken, workspace, path, cursor]),
  })
  const page = listing.error ? null : listing.data
  const folders = page?.objects.filter(item => item.workspace_id === workspace && item.kind === "folder") ?? []
  const next = page?.next_cursor
  const disabled = operations.blocked || listing.isRefreshing || !page
  const receipt = completed && !history.error && history.data?.receipts.find(item =>
    item.operation_id === completed.id && item.action === completed.action &&
    item.revision === revision && item.binding === binding)
  async function invoke(action: string) {
    if (disabled || !binding) return
    const active = scope()
    const owns = captureAuthSession(accessToken, expectedSessionId)
    setCompleted(undefined)
    const result = await operations.send(manifest.id, packageUrl(manifest.id) + "/invoke", {
      revision, binding, action, input: { directory: { workspace_id: workspace, path } },
    })
    if (active() && owns() && result) setCompleted({ id: result.operation_id, action })
  }
  return <>
    <div className="space-y-1 rounded-lg border p-2 text-sm">
      <div className="flex items-center gap-2 px-2">
        <span className="min-w-0 flex-1 font-medium wrap-anywhere" data-package-directory>
          {path ? "/" + path : t("packages.rootDirectory")}
        </span>
        {path && <Button type="button" size="sm" variant="ghost" disabled={operations.blocked}
          onClick={() => navigate(path.split("/").slice(0, -1).join("/"))}>{t("packages.up")}</Button>}
      </div>
      <ErrorState error={listing.error} onRetry={listing.reload} />
      {listing.isLoading && <p role="status" className="p-2 text-muted-foreground">{t("common.loading")}</p>}
      {page && !folders.length && <p className="p-2 text-muted-foreground">{t("packages.noFolders")}</p>}
      <div className="max-h-52 overflow-y-auto">
        {folders.map(folder => <Button type="button" key={folder.id} size="sm" variant="ghost"
          className="w-full justify-start" disabled={disabled} data-package-folder={folder.path} onClick={() => navigate(folder.path)}>
          <Folder /><span className="truncate">{folder.name}</span>
        </Button>)}
      </div>
      {(next || cursors.length > 0) && <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" disabled={operations.blocked || !cursors.length}
          onClick={() => paginate(cursors.slice(0, -1))}>{t("packages.previousPage")}</Button>
        <Button type="button" size="sm" variant="outline" disabled={disabled || !next}
          onClick={() => next && paginate([...cursors, next])}>{t("packages.nextPage")}</Button>
      </div>}
    </div>
    {directoryOperations(installation).map(([id, operation]) => <div key={id} className="space-y-2">
      <p className="text-sm wrap-anywhere text-muted-foreground">{operation.description}</p>
      <Button type="button" disabled={disabled} data-package-operation={id}
        onClick={() => void invoke(id)}>{operation.title}</Button>
    </div>)}
    {completed && <div role="status" data-package-service-result={completed.id}>
      {receipt && page ? <ReceiptResult id={manifest.id} receipt={receipt} /> :
        <p className="text-sm text-muted-foreground">{t(history.isLoading || history.isRefreshing ? "common.loading" : "packages.resultUnavailable")}</p>}
    </div>}
  </>
}

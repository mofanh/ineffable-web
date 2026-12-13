import { useCallback, useLayoutEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Folder } from "lucide-react"
import { ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { listWorkspaceDirectory, listWorkspaces } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { useApiResource } from "@/lib/app/use-api-resource"
import { useActionScope } from "@/lib/app/use-action-scope"
import { directoryOperations, packageUrl, type Installation, type Receipt, type Session } from "./api"
import { CurrentServiceReceipt } from "../package-receipt"
import type { usePackageOperations } from "./operations"
import { usePackageHost } from "./host"

type Props = {
  installation: Installation
  session: Session
  operations: ReturnType<typeof usePackageOperations>
}

type Selection = Props & { workspace: string; checking: boolean; clear: () => void }

// Membership and directory access can change independently of an installation.
// Follow the host's visibility, focus, reconnect and periodic catalog reads.
function useRevalidateDirectory(reload: () => Promise<unknown>) {
  const host = usePackageHost()
  const catalog = host?.catalog.data
  useLayoutEffect(() => {
    if (catalog) void reload()
  }, [catalog, reload])
}

// Directory selection is private to this page. It never changes the workspace
// of a conversation and neither the selection nor the result enters the iframe.
export function DirectoryOperations(props: Props) {
  const { t } = useTranslation()
  const { session: { accessToken }, operations } = props
  const [workspace, setWorkspace] = useState("")
  const [lostAccess, setLostAccess] = useState(false)
  const spaces = useApiResource({ load: useCallback(() => listWorkspaces(accessToken), [accessToken]) })
  useRevalidateDirectory(spaces.reload)
  const choices = spaces.error ? [] : spaces.data?.workspaces ?? []
  const selected = choices.some(space => space.id === workspace) ? workspace : ""
  const clear = useCallback(() => {
    setWorkspace("")
    setLostAccess(true)
  }, [])
  useLayoutEffect(() => {
    if (workspace && !selected && (spaces.data || spaces.error)) clear()
  }, [workspace, selected, spaces.data, spaces.error, clear])
  return <FormSection title={t("packages.onlineDirectory")}>
    <div className="flex items-end gap-2">
      <FormField label={t("packages.workspace")} className="min-w-0">
        <FormControl>
          <select data-package-workspace value={selected} disabled={operations.blocked || !choices.length || spaces.isRefreshing}
            className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm max-md:h-11 max-md:text-base"
            onChange={event => { setLostAccess(false); setWorkspace(event.target.value) }}>
            <option value="">{t(spaces.isLoading ? "common.loading" : !choices.length ? "packages.noSpaces" : "packages.chooseSpace")}</option>
            {choices.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
          </select>
        </FormControl>
      </FormField>
      <Button type="button" size="sm" variant="outline" disabled={operations.blocked || spaces.isLoading || spaces.isRefreshing}
        onClick={() => { setLostAccess(false); setWorkspace(""); void spaces.reload() }}>{t("common.refresh")}</Button>
    </div>
    <ErrorState error={spaces.error} onRetry={spaces.reload} />
    {lostAccess && !spaces.error && <p role="status" className="text-sm text-muted-foreground">{t("packages.directoryChanged")}</p>}
    {selected && <DirectoryBrowser key={selected} {...props} workspace={selected} clear={clear} checking={spaces.isRefreshing} />}
  </FormSection>
}

function DirectoryBrowser(props: Selection) {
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
  installation, operations, session, workspace, path, cursors, navigate, paginate, clear, checking,
}: Selection & {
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
  const [completed, setCompleted] = useState<Receipt>()
  const listing = useApiResource({
    load: useCallback(async () => {
      const page = await listWorkspaceDirectory(accessToken, workspace, path, cursor)
      if (page.workspace_id !== workspace) throw new TypeError()
      return page
    }, [accessToken, workspace, path, cursor]),
  })
  useRevalidateDirectory(listing.reload)
  const withdrawn = [401, 403, 404].includes(listing.error?.status ?? 0)
  useLayoutEffect(() => {
    if (withdrawn) clear()
  }, [withdrawn, clear])
  const page = listing.error ? null : listing.data
  const folders = page?.objects.filter(item => item.workspace_id === workspace && item.kind === "folder") ?? []
  const next = page?.next_cursor
  const disabled = operations.blocked || checking || listing.isRefreshing || !page
  async function invoke(action: string) {
    if (disabled || !binding) return
    const active = scope()
    const owns = captureAuthSession(accessToken, expectedSessionId)
    setCompleted(undefined)
    const result = await operations.send(manifest.id, packageUrl(manifest.id) + "/invoke", {
      revision, binding, action, input: { directory: { workspace_id: workspace, path } },
    })
    if (active() && owns() && result && result.action === action &&
      result.revision === revision && result.binding === binding) setCompleted(result)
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
    {completed && page && <div role="status" data-package-service-result={completed.operation_id}>
      <CurrentServiceReceipt key={completed.operation_id} operation={completed.operation_id} id={manifest.id} receipt={completed} session={session} />
    </div>}
  </>
}

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { FolderIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter } from "@/components/app/app-dialog"
import { FormControl, FormField } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { useApiResource } from "@/lib/app/use-api-resource"
import { normalizeAppError } from "@/lib/app/api-errors"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { readMachinePage, type MachineFilePage } from "@/features/workspace/api/sandbox-file-browser"

type Directory = { environment_id: string; path: string; title: string }
type Listing = Extract<MachineFilePage, { kind: "list_dir" }>

function isDirectoryName(name: string) {
  return name !== "" && name !== "." && name !== ".." && !name.includes("/") && !name.includes("\\")
}

export function WorkingDirectoryPicker({ token, onClose, onPick }: {
  token: string
  onClose(): void
  onPick(directory: Directory): Promise<void>
}) {
  const { t } = useTranslation()
  const environments = useApiResource({
    enabled: true,
    load: useCallback(() => listSandboxWorkspaceEnvironments(token, null), [token]),
  })
  const options = environments.data?.environments.filter(item => ["bound", "ready", "busy"].includes(item.status)) ?? []
  const [selection, setSelection] = useState({ environment: "", path: "." })
  const environment = selection.environment || options[0]?.environment_id
  const [listing, setListing] = useState<Listing | null>(null)
  const [handle, setHandle] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef<AbortController | null>(null)
  const environmentLabel = useId()
  const { path } = selection

  const read = useCallback(async (env: string, path: string, cursor?: string, existing?: string) => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError("")
    try {
      const result = await readMachinePage(token, env, { operation: "list_dir", path, limit: 100, cursor }, controller.signal, existing)
      if (controller.signal.aborted) return
      if (result.kind === "list_dir") {
        setHandle(null)
        setListing(previous => cursor && previous
          ? { ...result, entries: [...previous.entries, ...result.entries] } : result)
      } else if (result.kind === "pending") setHandle(result.handle)
    } catch (caught) {
      if (!controller.signal.aborted) setError(normalizeAppError(caught).message)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [token])

  useEffect(() => {
    setListing(null)
    setHandle(null)
    if (environment) void read(environment, path)
    return () => pending.current?.abort()
  }, [environment, path, read])

  function navigate(env: string, path: string) {
    pending.current?.abort()
    setListing(null)
    setHandle(null)
    setSelection({ environment: env, path })
  }

  function environmentTitle(id: string) {
    const option = options.find(item => item.environment_id === id)
    return environments.data?.providers.find(item => item.provider_id === option?.provider_id)?.display_name || id
  }

  async function pick() {
    if (!environment || !listing || saving) return
    setSaving(true)
    setError("")
    try {
      await onPick({ environment_id: environment, path, title: path === "." ? environmentTitle(environment) : path.split("/").at(-1)! })
    } catch (caught) {
      setError(normalizeAppError(caught).message)
      setSaving(false)
    }
  }

  return <AppDialog open onOpenChange={open => { if (!open && !saving) onClose() }}
    title={t("sidebarDirectory.add")} maxWidth="lg">
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("sidebarDirectory.pick")}</p>
      {environments.error && <p role="alert" className="text-sm text-destructive">{normalizeAppError(environments.error).message}</p>}
      {options.length ? <FormField label={t("sidebarDirectory.machine")} htmlFor={environmentLabel}>
        <FormControl><select id={environmentLabel} className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={environment} disabled={saving} onChange={event => navigate(event.target.value, ".")}>
          {options.map(item => <option key={item.environment_id} value={item.environment_id}>{environmentTitle(item.environment_id)}</option>)}
        </select></FormControl>
      </FormField> : <p role="status" className="text-sm text-muted-foreground">
        {environments.isLoading ? t("common.loading") : t("sidebarDirectory.noEnvironments")}
      </p>}
      {environment && <div className="space-y-1">
        <div className="flex min-w-0 items-center gap-2">
          {path !== "." && <Button type="button" size="sm" variant="ghost" disabled={saving}
            onClick={() => navigate(environment, path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".")}>{t("sidebarDirectory.parent")}</Button>}
          <span className="truncate text-sm" title={path}>{path === "." ? t("sidebarDirectory.root") : path}</span>
        </div>
        <div className="max-h-64 overflow-y-auto rounded-md border p-1" aria-busy={loading}>
          {listing?.entries.filter(item => item.is_dir && isDirectoryName(item.name)).map(item => <Button key={item.path} type="button" variant="ghost"
            className="flex w-full justify-start" disabled={saving}
            onClick={() => navigate(environment, path === "." ? item.name : path + "/" + item.name)}>
            <FolderIcon aria-hidden="true" /><span className="truncate">{item.name}</span>
          </Button>)}
          {handle && <Button type="button" variant="ghost" disabled={loading || saving}
            onClick={() => void read(environment, path, listing?.next_cursor, handle)}>{t("workbench.resumeRead")}</Button>}
          {!handle && listing?.next_cursor && <Button type="button" variant="ghost" disabled={loading || saving}
            onClick={() => void read(environment, path, listing.next_cursor)}>{t("common.loadMore")}</Button>}
          {loading && <p role="status" className="p-2 text-sm text-muted-foreground">{t("common.loading")}</p>}
        </div>
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
    <AppDialogFooter>
      <Button variant="outline" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
      <Button disabled={!listing || saving} onClick={() => void pick()}>{t("sidebarDirectory.addCurrent")}</Button>
    </AppDialogFooter>
  </AppDialog>
}

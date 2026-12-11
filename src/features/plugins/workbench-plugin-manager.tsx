import { useRef, useState, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { Activity, Cloud, FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { DataState, ErrorState } from "@/components/app"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { requestApiJson } from "@/lib/api/base-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import {
  pluginNameKey, refreshWorkbenchPluginCatalog, useWorkbenchPluginCatalog, workbenchPluginsPath,
  type WorkbenchManifest, type WorkbenchSource,
} from "./workbench-plugin-api"
import { PluginCatalogRow } from "./plugin-catalog-row"

export function WorkbenchPluginManager({ catalog, fileInput }: {
  catalog: ReturnType<typeof useWorkbenchPluginCatalog>
  fileInput: RefObject<HTMLInputElement | null>
}) {
  const { accessToken, currentSessionId } = useAuthSession()
  const { t } = useTranslation()
  const lock = useRef(false)
  const importAttempt = useRef(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [pendingImport, setPendingImport] = useState<{ filename: string; manifest: WorkbenchManifest }>()
  const [removing, setRemoving] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  const installed = catalog.data?.installed ?? []
  const name = (manifest: WorkbenchManifest) => {
    const key = pluginNameKey(manifest.id)
    return key ? t(key) : manifest.name
  }

  async function change(method: "POST" | "PUT" | "DELETE", body: unknown, id?: string) {
    if (!currentSessionId || lock.current) return false
    const currentSession = captureAuthSession(accessToken, currentSessionId)
    lock.current = true
    setBusy(true)
    setError("")
    const path = id ? `${workbenchPluginsPath}/${encodeURIComponent(id)}` : workbenchPluginsPath
    try {
      await requestApiJson(path, {
        method, body, accessToken, expectedSessionId: currentSessionId,
      })
      if (!currentSession()) return false
      refreshWorkbenchPluginCatalog(currentSessionId)
      setRemoving(undefined)
      if (method === "DELETE") setExpanded(undefined)
      return true
    } catch (cause) {
      if (!currentSession()) return false
      setError(normalizeAppError(cause).message)
      refreshWorkbenchPluginCatalog(currentSessionId)
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function toggleSource(source: WorkbenchSource) {
    if (!currentSessionId || lock.current) return
    const currentSession = captureAuthSession(accessToken, currentSessionId)
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await requestApiJson(`${workbenchPluginsPath}/sources/${source.source}`, {
        method: "PUT", accessToken, expectedSessionId: currentSessionId,
        body: { revision: source.revision, enabled: !source.enabled },
      })
      if (!currentSession()) return
      refreshWorkbenchPluginCatalog(currentSessionId)
    } catch (cause) {
      if (!currentSession()) return
      setError(normalizeAppError(cause).message)
      refreshWorkbenchPluginCatalog(currentSessionId)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function importManifest(file: File) {
    const attempt = ++importAttempt.current
    const ownsSession = captureAuthSession(accessToken, currentSessionId ?? undefined)
    setError("")
    setPendingImport(undefined)
    if (file.size > 16 * 1024) {
      setError(t("workbenchPlugins.invalidManifest"))
      return
    }
    try {
      const manifest = JSON.parse(await file.text()) as WorkbenchManifest
      if (!manifest || typeof manifest.id !== "string" || typeof manifest.name !== "string"
        || typeof manifest.version !== "string") throw new Error()
      if (attempt !== importAttempt.current || !ownsSession()) return
      setPendingImport({ filename: file.name, manifest })
    } catch {
      if (attempt !== importAttempt.current || !ownsSession()) return
      setError(t("workbenchPlugins.invalidManifest"))
    }
  }

  const description = (manifest: WorkbenchManifest) => pluginNameKey(manifest.id)
    ? t("workbenchPlugins.activityDescription") : manifest.description

  return <>
    <li hidden>
      <input hidden ref={fileInput} type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ""
        if (file) void importManifest(file)
      }} />
    </li>
    {error && <li role="alert" className="mb-2 text-sm text-destructive">{error}</li>}
    {pendingImport && <li className="mb-2 space-y-2 rounded-lg border p-3 text-sm">
      <p className="break-words">{pendingImport.manifest.name} · {pendingImport.manifest.version}</p>
      <p className="break-words text-muted-foreground">{pendingImport.filename}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => {
          void change("POST", {
            source: "manifest", manifest: pendingImport.manifest,
            revision: installed.find(row => row.manifest.id === pendingImport.manifest.id)?.revision,
          }).then(saved => {
            if (saved) setPendingImport(current => current === pendingImport ? undefined : current)
          })
        }}>{t("workbenchPlugins.install")}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setPendingImport(undefined)}>{t("common.cancel")}</Button>
      </div>
    </li>}
    {!catalog.data && <li><DataState state={catalog.state} error={catalog.error} onRetry={catalog.reload}>{null}</DataState></li>}
    {catalog.data && catalog.error && <li><ErrorState error={catalog.error} onRetry={catalog.reload} /></li>}
    {catalog.data?.sources?.map(source => {
      const title = t(source.source === "sandbox" ? "fileBrowser.machines" : "fileBrowser.spaces")
      return <PluginCatalogRow key={source.source} title={title} data-workbench-source={source.source}
        icon={source.source === "sandbox" ? <FolderOpen className="text-sky-700 dark:text-sky-400" /> : <Cloud className="text-indigo-600 dark:text-indigo-400" />}
        action={<Switch aria-label={title} checked={source.enabled} disabled={busy}
          onCheckedChange={() => void toggleSource(source)} />} />
    })}
    {catalog.data?.available.filter(manifest => !installed.some(row => row.manifest.id === manifest.id)).map(manifest =>
      <PluginCatalogRow key={manifest.id} title={name(manifest)} description={description(manifest)}
        icon={<Activity className="text-teal-700 dark:text-teal-400" />}
        action={<Button size="sm" type="button" variant="outline" disabled={busy}
          onClick={() => void change("POST", { source: "catalog", id: manifest.id })}>{t("workbenchPlugins.install")}</Button>} />)}
    {installed.map(row => {
      const { manifest, revision, enabled, page_size } = row
      const title = name(manifest)
      const update = catalog.data?.available.find(available => available.id === manifest.id && available.version !== manifest.version)
      const open = expanded === manifest.id
      return <PluginCatalogRow key={manifest.id} title={title} description={description(manifest)}
        version={manifest.version} icon={<Activity className="text-teal-700 dark:text-teal-400" />}
        data-workbench-plugin={manifest.id}
        action={<Switch aria-label={title} checked={enabled} disabled={busy}
          onCheckedChange={checked => void change("PUT", { revision, enabled: checked, page_size }, manifest.id)} />}
        disclosure={{ open, toggle: () => { setExpanded(open ? undefined : manifest.id); setRemoving(undefined) }, content: <>
          <form key={revision} className="flex flex-wrap items-center gap-2" onSubmit={event => {
            event.preventDefault()
            const page_size = Number(new FormData(event.currentTarget).get("page_size"))
            if (page_size !== row.page_size) void change("PUT", { revision, enabled, page_size }, manifest.id)
          }}>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              {t("workbenchPlugins.rowsPerPage")}
              <input className="h-8 w-16 rounded-md border bg-background px-2 max-sm:text-base" type="number" min="1" max="25" name="page_size" defaultValue={page_size} required />
            </label>
            <Button size="sm" type="submit" variant="outline" disabled={busy}>{t("common.save")}</Button>
            {update && <Button size="sm" type="button" variant="outline" disabled={busy}
              onClick={() => void change("POST", { source: "catalog", id: manifest.id, revision })}>{t("workbenchPlugins.update", { version: update.version })}</Button>}
            {removing !== manifest.id && <Button size="sm" type="button" variant="ghost" disabled={busy}
              className="text-destructive" onClick={() => setRemoving(manifest.id)}>{t("workbenchPlugins.remove")}</Button>}
          </form>
          {removing === manifest.id && <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-sm">{t("workbenchPlugins.removePrompt", { name: title })}</span>
            <Button type="button" size="sm" variant="destructive" disabled={busy}
              onClick={() => void change("DELETE", { revision }, manifest.id)}>{t("workbenchPlugins.remove")}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(undefined)}>{t("common.cancel")}</Button>
          </div>}
        </> }} />
    })}
  </>
}

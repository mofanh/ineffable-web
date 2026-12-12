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
import { WorkbenchInstallDialog, type InstallSource } from "./workbench-install-dialog"
import { WorkbenchFacts, type PluginFilter } from "./plugin-details"
import { PluginCatalogRow } from "./plugin-catalog-row"

export function WorkbenchPluginManager({ catalog, fileInput, paste, onClosePaste, matches }: {
  paste: boolean
  onClosePaste: () => void
  matches: PluginFilter
  catalog: ReturnType<typeof useWorkbenchPluginCatalog>
  fileInput: RefObject<HTMLInputElement | null>
}) {
  const { accessToken, currentSessionId } = useAuthSession()
  const { t } = useTranslation()
  const lock = useRef(false)
  const updateInput = useRef<HTMLInputElement>(null)
  const target = useRef<{ id: string; revision: string } | null>(null)
  const [installSource, setInstallSource] = useState<InstallSource>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [removing, setRemoving] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  const installed = catalog.data?.installed ?? []
  const name = (manifest: WorkbenchManifest) => {
    const key = pluginNameKey(manifest.id)
    return key ? t(key) : manifest.name
  }

  async function change(method: "PUT" | "DELETE", body: unknown, id: string) {
    if (!currentSessionId || lock.current) return false
    const currentSession = captureAuthSession(accessToken, currentSessionId)
    lock.current = true
    setBusy(true)
    setError("")
    const path = `${workbenchPluginsPath}/${encodeURIComponent(id)}`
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

  const source = paste ? "paste" : installSource
  const visible = (manifest: WorkbenchManifest, kind: "installed" | "available") =>
    matches(kind, name(manifest), manifest.id, description(manifest), ...manifest.views.map(view => view.name))
  const description = (manifest: WorkbenchManifest) => pluginNameKey(manifest.id)
    ? t("workbenchPlugins.activityDescription") : manifest.description

  return <>
    <li hidden>
      <input hidden ref={updateInput} type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ""
        if (file && target.current) setInstallSource({ file, expected: target.current })
        target.current = null
      }} />
      <input hidden ref={fileInput} type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ""
        if (file) setInstallSource({ file })
      }} />
    </li>
    {error && <li role="alert" className="mb-2 text-sm text-destructive">{error}</li>}
    {source && <WorkbenchInstallDialog locked={busy} source={source} close={() => { setInstallSource(undefined); onClosePaste() }} />}
    {!catalog.data && <li><DataState state={catalog.state} error={catalog.error} onRetry={catalog.reload}>{null}</DataState></li>}
    {catalog.data && catalog.error && <li><ErrorState error={catalog.error} onRetry={catalog.reload} /></li>}
    {catalog.data?.sources?.map(source => {
      const title = t(source.source === "sandbox" ? "fileBrowser.machines" : "fileBrowser.spaces")
      const hint = t(source.source === "sandbox" ? "pluginHub.machineSource" : "pluginHub.spaceSource")
      if (!matches("source", title, hint)) return null
      return <PluginCatalogRow key={source.source} description={hint} title={title} data-workbench-source={source.source}
        icon={source.source === "sandbox" ? <FolderOpen className="text-sky-700 dark:text-sky-400" /> : <Cloud className="text-indigo-600 dark:text-indigo-400" />}
        action={<Switch aria-label={title} checked={source.enabled} disabled={busy}
          onCheckedChange={() => void toggleSource(source)} />} />
    })}
    {catalog.data?.available.filter(manifest => visible(manifest, "available") && !installed.some(row => row.manifest.id === manifest.id)).map(manifest =>
      <PluginCatalogRow key={manifest.id} title={name(manifest)} description={description(manifest)}
        version={manifest.version} icon={<Activity className="text-teal-700 dark:text-teal-400" />}
        disclosure={{ open: expanded === manifest.id, toggle: () => setExpanded(expanded === manifest.id ? undefined : manifest.id),
          content: <WorkbenchFacts manifest={manifest} /> }}
        action={<Button size="sm" type="button" variant="outline" disabled={busy}
          onClick={() => setInstallSource({ catalog: manifest.id })}>{t("workbenchPlugins.install")}</Button>} />)}
    {installed.filter(row => visible(row.manifest, "installed")).map(row => {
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
          <WorkbenchFacts manifest={manifest} />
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
              onClick={() => setInstallSource({ catalog: manifest.id })}>{t("workbenchPlugins.update", { version: update.version })}</Button>}
            {!pluginNameKey(manifest.id) && <Button size="sm" type="button" variant="outline" disabled={busy}
              onClick={() => { target.current = { id: manifest.id, revision }; updateInput.current?.click() }}>{t("pluginHub.importUpdate")}</Button>}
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

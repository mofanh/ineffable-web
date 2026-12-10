import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { DataState } from "@/components/app"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { requestApiJson } from "@/lib/api/base-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import {
  pluginNameKey, updateWorkbenchPluginCatalog, useWorkbenchPluginCatalog, workbenchPluginsPath,
  type WorkbenchInstallation, type WorkbenchManifest, type WorkbenchSource,
} from "./workbench-plugin-api"

export function WorkbenchPluginManager() {
  const { accessToken, currentSessionId } = useAuthSession()
  const { t } = useTranslation()
  const catalog = useWorkbenchPluginCatalog()
  const fileInput = useRef<HTMLInputElement>(null)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [pendingImport, setPendingImport] = useState<{ filename: string; manifest: WorkbenchManifest }>()
  const [removing, setRemoving] = useState<string>()
  const installed = catalog.data?.installed ?? []
  const name = (manifest: WorkbenchManifest) => {
    const key = pluginNameKey(manifest.id)
    return key ? t(key) : manifest.name
  }

  async function change(method: "POST" | "PUT" | "DELETE", body: unknown, id?: string) {
    if (!currentSessionId || lock.current) return
    const currentSession = captureAuthSession(accessToken, currentSessionId)
    lock.current = true
    setBusy(true)
    setError("")
    const path = id ? `${workbenchPluginsPath}/${encodeURIComponent(id)}` : workbenchPluginsPath
    try {
      const saved = await requestApiJson<WorkbenchInstallation | null>(path, {
        method, body, accessToken, expectedSessionId: currentSessionId,
      })
      if (!currentSession()) return
      updateWorkbenchPluginCatalog(currentSessionId, current => {
        const pluginId = saved?.manifest.id ?? id
        const retained = (current?.installed ?? []).filter(item => item.manifest.id !== pluginId)
        return { ...current, available: current?.available ?? [], installed: saved ? [...retained, saved] : retained }
      })
      setPendingImport(undefined)
      setRemoving(undefined)
    } catch (cause) {
      setError(normalizeAppError(cause).message)
      void catalog.reload()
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
      const saved = await requestApiJson<WorkbenchSource>(`${workbenchPluginsPath}/sources/${source.source}`, {
        method: "PUT", accessToken, expectedSessionId: currentSessionId,
        body: { revision: source.revision, enabled: !source.enabled },
      })
      if (!currentSession()) return
      updateWorkbenchPluginCatalog(currentSessionId, current => ({
        available: current?.available ?? [], installed: current?.installed ?? [],
        sources: [...(current?.sources ?? []).filter(item => item.source !== saved.source), saved],
      }))
    } catch (cause) {
      setError(normalizeAppError(cause).message)
      void catalog.reload()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function importManifest(file: File) {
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
      setPendingImport({ filename: file.name, manifest })
    } catch {
      setError(t("workbenchPlugins.invalidManifest"))
    }
  }

  return <section className="space-y-3" data-workbench-plugins>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-medium">{t("workbenchPlugins.title")}</h2>
      <Button size="sm" type="button" variant="outline" disabled={busy || catalog.state !== "success"}
        onClick={() => fileInput.current?.click()}>{t("workbenchPlugins.import")}</Button>
      <input hidden ref={fileInput} type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ""
        if (file) void importManifest(file)
      }} />
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {pendingImport && <div className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="break-words">{pendingImport.manifest.name} · {pendingImport.manifest.version}</p>
      <p className="break-words text-muted-foreground">{pendingImport.filename}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => void change("POST", {
          source: "manifest", manifest: pendingImport.manifest,
          revision: installed.find(row => row.manifest.id === pendingImport.manifest.id)?.revision,
        })}>{t("workbenchPlugins.install")}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setPendingImport(undefined)}>{t("common.cancel")}</Button>
      </div>
    </div>}
    <DataState state={catalog.state} error={catalog.error} onRetry={catalog.reload}>
      <ul className="divide-y rounded-lg border">
        {catalog.data?.sources?.map(source => <li key={source.source} className="flex items-center justify-between gap-3 p-3" data-workbench-source={source.source}>
          <p className="text-sm font-medium">{t(source.source === "sandbox" ? "fileBrowser.machines" : "fileBrowser.spaces")}</p>
          <Button size="sm" type="button" variant="outline" disabled={busy} aria-pressed={source.enabled}
            onClick={() => void toggleSource(source)}>{t(source.enabled ? "workbenchPlugins.disable" : "workbenchPlugins.enable")}</Button>
        </li>)}
        {catalog.data?.available.filter(manifest => !installed.some(row => row.manifest.id === manifest.id)).map(manifest =>
          <li key={manifest.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{name(manifest)}</p>
              <p className="text-xs text-muted-foreground">{t("workbenchPlugins.activityDescription")}</p>
            </div>
            <Button size="sm" type="button" disabled={busy} onClick={() => void change("POST", { source: "catalog", id: manifest.id })}>{t("workbenchPlugins.install")}</Button>
          </li>)}
        {installed.map(row => {
          const { manifest, revision, enabled, page_size } = row
          const update = catalog.data?.available.find(available => available.id === manifest.id && available.version !== manifest.version)
          return <li key={manifest.id} className="space-y-2 p-3" data-workbench-plugin={manifest.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1 break-words">
                <p className="text-sm font-medium">{name(manifest)} <span className="font-normal text-muted-foreground">{manifest.version}</span></p>
                {manifest.description && <p className="text-xs text-muted-foreground">{pluginNameKey(manifest.id) ? t("workbenchPlugins.activityDescription") : manifest.description}</p>}
              </div>
              <Button size="sm" type="button" variant="outline" disabled={busy} aria-pressed={enabled}
                onClick={() => void change("PUT", { revision, enabled: !enabled, page_size }, manifest.id)}>{t(enabled ? "workbenchPlugins.disable" : "workbenchPlugins.enable")}</Button>
            </div>
            <form key={revision} className="flex flex-wrap items-center gap-2" onSubmit={event => {
              event.preventDefault()
              const page_size = Number(new FormData(event.currentTarget).get("page_size"))
              if (page_size !== row.page_size) void change("PUT", { revision, enabled, page_size }, manifest.id)
            }}>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                {t("workbenchPlugins.rowsPerPage")}
                <input className="h-8 w-16 rounded-md border bg-background px-2" type="number" min="1" max="25" name="page_size" defaultValue={page_size} required />
              </label>
              <Button size="sm" type="submit" variant="ghost" disabled={busy}>{t("common.save")}</Button>
              {update && <Button size="sm" type="button" variant="outline" disabled={busy}
                onClick={() => void change("POST", { source: "catalog", id: manifest.id, revision })}>{t("workbenchPlugins.update", { version: update.version })}</Button>}
              {removing !== manifest.id && <Button size="sm" type="button" variant="ghost" disabled={busy}
                onClick={() => setRemoving(manifest.id)}>{t("workbenchPlugins.remove")}</Button>}
            </form>
            {removing === manifest.id && <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">{t("workbenchPlugins.removePrompt", { name: name(manifest) })}</span>
              <Button type="button" size="sm" variant="destructive" disabled={busy}
                onClick={() => void change("DELETE", { revision }, manifest.id)}>{t("workbenchPlugins.remove")}</Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(undefined)}>{t("common.cancel")}</Button>
            </div>}
          </li>
        })}
      </ul>
    </DataState>
  </section>
}

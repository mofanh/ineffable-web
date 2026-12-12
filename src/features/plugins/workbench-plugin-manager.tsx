import { useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Activity, Cloud, FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { FormSection } from "@/components/app"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { requestApiJson } from "@/lib/api/base-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { useActionScope } from "@/lib/app/use-action-scope"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import {
  pluginNameKey, refreshWorkbenchPluginCatalog, workbenchPluginsPath,
  type useWorkbenchPluginCatalog, type WorkbenchManifest,
} from "./workbench-plugin-api"
import { WorkbenchInstallDialog, type InstallSource } from "./workbench-install-dialog"
import { PluginFacts, WorkbenchFacts } from "./plugin-details"
import type { PluginEntry } from "./plugin-catalog-row"

export function useWorkbenchPlugins(catalog: ReturnType<typeof useWorkbenchPluginCatalog>, selected: string | null, goBack: () => void) {
  const { accessToken, currentSessionId } = useAuthSession()
  const { t } = useTranslation()
  const lock = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const target = useRef<{ id: string; revision: string } | null>(null)
  const [installSource, setInstallSource] = useState<InstallSource>()
  const [pendingPath, setPendingPath] = useState<string>()
  const busy = pendingPath !== undefined
  // A catalog refresh drops the mounted form. Retain edits only for the
  // installation and revision that supplied their starting value.
  const [draft, setDraft] = useState<{ id: string; revision: string; value: string }>()
  const scope = useActionScope(selected ?? "")
  useLayoutEffect(() => {
    target.current = null
    setInstallSource(undefined)
    setDraft(undefined)
  }, [selected])

  async function change(path: string, body: unknown, remove?: { title: string; trigger: HTMLElement }) {
    if (!currentSessionId || lock.current) return
    const owns = captureAuthSession(accessToken, currentSessionId)
    const active = scope()
    lock.current = true
    try {
      if (remove) {
        const approved = await confirm({
          title: t("workbenchPlugins.removePrompt", { name: remove.title }),
          confirmLabel: t("workbenchPlugins.remove"), variant: "destructive", returnFocusTo: remove.trigger,
        })
        if (!approved || !owns() || !active()) return
      }
      setPendingPath(path)
      await requestApiJson(workbenchPluginsPath + "/" + path, {
        method: remove ? "DELETE" : "PUT", body, accessToken, expectedSessionId: currentSessionId,
      })
      if (!owns()) return
      refreshWorkbenchPluginCatalog(currentSessionId)
      if (remove && active()) goBack()
    } catch (cause) {
      if (!owns()) return
      if (active()) notify.error({ title: normalizeAppError(cause).message })
      refreshWorkbenchPluginCatalog(currentSessionId)
    } finally {
      lock.current = false
      setPendingPath(undefined)
    }
  }

  const entries: PluginEntry[] = []
  for (const source of catalog.data?.sources ?? []) {
    const machine = source.source === "sandbox"
    const title = t(machine ? "fileBrowser.machines" : "fileBrowser.spaces")
    entries.push({
      id: "source:" + source.source, kind: "source", title,
      description: t(machine ? "pluginHub.machineSource" : "pluginHub.spaceSource"),
      attributes: { "data-workbench-source": source.source },
      icon: machine ? <FolderOpen className="text-sky-700 dark:text-sky-400" /> : <Cloud className="text-indigo-600 dark:text-indigo-400" />,
      action: <Switch aria-label={title} checked={source.enabled} disabled={busy}
        onCheckedChange={enabled => void change("sources/" + source.source, { revision: source.revision, enabled })} />,
      detail: { content: <PluginFacts rows={[
        [t("pluginHub.account"), t(source.enabled ? "delegationPlugins.state.enabled" : "delegationPlugins.state.disabled")],
        [t("pluginHub.access"), t(machine ? "pluginHub.machineScope" : "pluginHub.spaceScope")],
      ]} /> },
    })
  }

  function summary(manifest: WorkbenchManifest) {
    const key = pluginNameKey(manifest.id)
    return {
      id: "workbench:" + manifest.id,
      title: key ? t(key) : manifest.name,
      description: key ? t("workbenchPlugins.activityDescription") : manifest.description,
      keywords: manifest.views.map(view => view.name),
      version: manifest.version,
      icon: <Activity className="text-teal-700 dark:text-teal-400" />,
    }
  }
  const installed = catalog.data?.installed ?? []
  const available = catalog.data?.available ?? []
  for (const manifest of available) {
    if (installed.some(row => row.manifest.id === manifest.id)) continue
    entries.push({
      ...summary(manifest), kind: "available",
      action: <Button size="sm" type="button" variant="outline" disabled={busy}
        onClick={() => setInstallSource({ catalog: manifest.id })}>{t("workbenchPlugins.install")}</Button>,
      detail: { content: <WorkbenchFacts manifest={manifest} /> },
    })
  }
  for (const row of installed) {
    const { manifest, revision, enabled, page_size } = row
    const header = summary(manifest)
    const path = encodeURIComponent(manifest.id)
    const sizeValue = draft?.id === manifest.id && draft.revision === revision ? draft.value : String(page_size)
    const update = available.find(item => item.id === manifest.id && item.version !== manifest.version)
    entries.push({
      ...header, kind: "installed", attributes: { "data-workbench-plugin": manifest.id },
      action: <Switch aria-label={header.title} checked={enabled} disabled={busy}
        onCheckedChange={checked => void change(path, { revision, enabled: checked, page_size })} />,
      detail: {
        actions: <>
          {update && <Button size="sm" type="button" variant="outline" disabled={busy}
            onClick={() => setInstallSource({ catalog: manifest.id })}>{t("workbenchPlugins.update", { version: update.version })}</Button>}
          {!pluginNameKey(manifest.id) && <Button size="sm" type="button" variant="outline" disabled={busy}
            onClick={() => { target.current = { id: manifest.id, revision }; fileInput.current?.click() }}>{t("pluginHub.importUpdate")}</Button>}
          <Button size="sm" type="button" variant="outline" disabled={busy} className="text-destructive"
            onClick={event => void change(path, { revision }, { title: header.title, trigger: event.currentTarget })}>
            {t("workbenchPlugins.remove")}
          </Button>
        </>,
        content: <>
          <WorkbenchFacts manifest={manifest} />
          <FormSection title={t("pluginHub.viewSettings")}>
            <form key={revision} className="flex flex-wrap items-center gap-3" onSubmit={event => {
              event.preventDefault()
              const size = Number(new FormData(event.currentTarget).get("page_size"))
              if (size !== page_size) void change(path, { revision, enabled, page_size: size })
            }}>
              <label className="flex items-center gap-3 text-sm">
                {t("workbenchPlugins.rowsPerPage")}
                <input className="h-9 w-20 rounded-md border bg-background px-2 max-md:h-11 max-md:text-base"
                  type="number" min="1" max="25" name="page_size" required disabled={pendingPath === path}
                  value={sizeValue} onChange={event => setDraft({ id: manifest.id, revision, value: event.target.value })} />
              </label>
              <Button type="submit" variant="outline" disabled={busy} className="max-md:min-h-11">{t("common.save")}</Button>
            </form>
          </FormSection>
        </>,
      },
    })
  }
  return {
    entries,
    paste: () => setInstallSource("paste"),
    importManifest: () => { target.current = null; fileInput.current?.click() },
    dialogs: <>
      <input hidden ref={fileInput} type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ""
        if (file && (!selected || target.current)) setInstallSource({ file, expected: target.current ?? undefined })
        target.current = null
      }} />
      {installSource && <WorkbenchInstallDialog locked={busy} source={installSource} close={() => setInstallSource(undefined)} />}
    </>,
  }
}

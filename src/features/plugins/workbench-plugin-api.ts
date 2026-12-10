import { useCallback } from "react"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { getApiResourceEntry } from "@/lib/app/api-resource-cache"

export const workbenchPluginsPath = "/gateway/v1/plugins/workbench"

type ViewSource = "background_tasks" | "subagents" | "task_mailboxes"
type ViewSpec = { id: string; name: string; source: ViewSource }
export type WorkbenchManifest = {
  schema_version: number
  id: string
  version: string
  name: string
  description: string
  views: ViewSpec[]
}
export type WorkbenchInstallation = {
  manifest: WorkbenchManifest
  revision: string
  digest: string
  enabled: boolean
  page_size: number
}
export type WorkbenchPluginView = ViewSpec & { key: string; pluginId: string; revision: string }
export type WorkbenchSource = { source: "sandbox" | "workspace"; revision: string | null; enabled: boolean }
type WorkbenchCatalog = { available: WorkbenchManifest[]; installed: WorkbenchInstallation[]; sources?: WorkbenchSource[] }
const catalogKey = (session: string | null) => ["workbench-plugins", session]

export function updateWorkbenchPluginCatalog(session: string, update: (current: WorkbenchCatalog | null) => WorkbenchCatalog) {
  getApiResourceEntry(JSON.stringify(catalogKey(session))).setData(update)
}

export function useWorkbenchPluginCatalog(enabled = true) {
  const { accessToken, currentSessionId } = useAuthSession()
  return useApiResource({
    enabled: Boolean(enabled && accessToken && currentSessionId),
    cacheKey: catalogKey(currentSessionId),
    load: useCallback(() => requestApiJson<WorkbenchCatalog>(workbenchPluginsPath, {
      accessToken, expectedSessionId: currentSessionId ?? undefined,
    }), [accessToken, currentSessionId]),
  })
}

export function workbenchPluginViews(catalog: WorkbenchCatalog | null): WorkbenchPluginView[] {
  return (catalog?.installed ?? []).filter(item => item.enabled).flatMap(({ manifest, revision }) =>
    manifest.views.map(view => ({ ...view, key: `native:${manifest.id}/${view.id}`, pluginId: manifest.id, revision })))
}

export function pluginNameKey(pluginId: string, view?: string) {
  if (pluginId !== "ineffable.conversation-activity") return undefined
  if (view === "tasks") return "sessionPanel.commands"
  if (view === "children") return "sessionPanel.children"
  return "workbenchPlugins.activity"
}

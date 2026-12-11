import { useCallback, useEffect } from "react"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { getApiResourceEntry, invalidateApiResourceCache } from "@/lib/app/api-resource-cache"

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
const catalogChannel = "ineffable-workbench-plugins"
const catalogStaleTime = 30_000
const conversationActivityId = "ineffable.conversation-activity"
const catalogSubscribers = new Map<string, number>()
let channel: BroadcastChannel | undefined

function reloadCatalogs(staleOnly: boolean) {
  for (const session of catalogSubscribers.keys()) {
    const key = catalogKey(session)
    if (staleOnly) {
      const entry = getApiResourceEntry(JSON.stringify(key))
      if (entry.inFlight || Date.now() - entry.getSnapshot().updatedAt < catalogStaleTime) continue
    }
    invalidateApiResourceCache(key, !staleOnly)
  }
}

const revalidateOnFocus = () => reloadCatalogs(true)

function watchCatalog(session: string) {
  if (!catalogSubscribers.size) {
    if (typeof BroadcastChannel === "function") {
      channel = new BroadcastChannel(catalogChannel)
      channel.onmessage = event => {
        if (event.data === "configuration-changed") reloadCatalogs(false)
      }
    }
    window.addEventListener("focus", revalidateOnFocus)
  }
  catalogSubscribers.set(session, (catalogSubscribers.get(session) ?? 0) + 1)
  return () => {
    const remaining = (catalogSubscribers.get(session) ?? 1) - 1
    if (remaining > 0) catalogSubscribers.set(session, remaining)
    else catalogSubscribers.delete(session)
    if (catalogSubscribers.size) return
    channel?.close()
    channel = undefined
    window.removeEventListener("focus", revalidateOnFocus)
  }
}

export function refreshWorkbenchPluginCatalog(session: string) {
  invalidateApiResourceCache(catalogKey(session), true)
  if (typeof BroadcastChannel === "function") {
    const sender = channel ?? new BroadcastChannel(catalogChannel)
    sender.postMessage("configuration-changed")
    if (!channel) sender.close()
  }
}

export function useWorkbenchPluginCatalog(enabled = true, observe = enabled) {
  const { accessToken, currentSessionId } = useAuthSession()
  return useSessionWorkbenchPluginCatalog(accessToken, currentSessionId, enabled, observe)
}

export function useSessionWorkbenchPluginCatalog(accessToken: string | null, currentSessionId: string | null, enabled: boolean, observe: boolean) {
  useEffect(() => {
    if (!observe || !accessToken || !currentSessionId) return
    return watchCatalog(currentSessionId)
  }, [accessToken, currentSessionId, observe])
  return useApiResource({
    enabled: Boolean(enabled && accessToken && currentSessionId),
    cacheKey: catalogKey(currentSessionId),
    staleTime: catalogStaleTime,
    load: useCallback(() => requestApiJson<WorkbenchCatalog>(workbenchPluginsPath, {
      accessToken, expectedSessionId: currentSessionId ?? undefined,
    }), [accessToken, currentSessionId]),
  })
}

export function workbenchPluginViews(catalog: WorkbenchCatalog | null): WorkbenchPluginView[] {
  return (catalog?.installed ?? []).filter(item => item.enabled && item.manifest.id !== conversationActivityId).flatMap(({ manifest, revision }) =>
    manifest.views.map(view => ({ ...view, key: `native:${manifest.id}/${view.id}`, pluginId: manifest.id, revision })))
}

export function workbenchActivityPageSize(catalog: WorkbenchCatalog | null) {
  return catalog?.installed.find(item => item.enabled && item.manifest.id === conversationActivityId)?.page_size
}

export function pluginNameKey(pluginId: string) {
  return pluginId === conversationActivityId ? "workbenchPlugins.activity" : undefined
}

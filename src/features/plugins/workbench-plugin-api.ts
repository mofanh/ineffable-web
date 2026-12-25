import { useCallback, useEffect } from "react"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { getApiResourceEntry, invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { usePackageHost } from "./packages/host"
import { serviceOperations, type WorkbenchView } from "./packages/api"

export const workbenchPluginsPath = "/gateway/v1/plugins/workbench"

type ExportedManifest = {
  schema_version: 1
  id: string
  version: string
  name: string
  description: string
  views: WorkbenchView[]
}
export type WorkbenchPluginView = WorkbenchView & { key: string; pluginId: string; revision: string }
export type WorkbenchSource = { source: "sandbox" | "workspace"; revision: string | null; enabled: boolean }
type WorkbenchCatalog = { exports?: ExportedManifest[]; sources?: WorkbenchSource[] }
const catalogKey = (session: string | null) => ["workbench-plugins", session]
const catalogChannel = "ineffable-workbench-plugins"
const catalogStaleTime = 30_000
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

// This key invalidates conversation catalogs. Only the Gateway knows which
// tools can be offered for a particular request, independently of Web loading.
export function usePackageToolRevision() {
  const host = usePackageHost()
  return JSON.stringify((host?.active ?? []).flatMap(({ installation }) => {
    const { manifest, revision, digest, binding } = installation
    if (!serviceOperations(manifest).some(([, op]) => op.surfaces.includes("tool"))) return []
    return [JSON.stringify([manifest.id, revision, digest, binding])]
  }).sort())
}

// The separate workbench request only supplies file preferences and export
// data. A view lives and dies with its signed, mounted package revision.
export function useWorkbenchContributions() {
  const host = usePackageHost()
  const views: WorkbenchPluginView[] = []
  let pageSize: number | undefined
  for (const { installation, module } of host?.active ?? []) {
    const { manifest, revision, config } = installation
    if (!module || !manifest.permissions.includes("workbench.views") || !manifest.workbench_views?.length) continue
    if (manifest.slots.includes("activity")) {
      const size = config.page_size
      if (typeof size === "number" && Number.isInteger(size) && size >= 1 && size <= 25) pageSize = Math.min(pageSize ?? size, size)
      continue
    }
    for (const view of manifest.workbench_views) {
      views.push({ ...view, key: `native:${manifest.id}/${view.id}`, pluginId: manifest.id, revision })
    }
  }
  return { views, pageSize, reload: host?.catalog.reload, loaded: !!host?.catalog.data }
}

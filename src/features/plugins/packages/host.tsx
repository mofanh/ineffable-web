import {
  createContext, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useState,
  type ReactNode,
} from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { imPackage, isBotPackage } from "@/features/channels/adapters"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { useApiResource, invalidateApiResourceCache } from "@/lib/app/use-api-resource"
import { catalogKey, detailPath, packageUrl, pagePath, readCatalog, type Catalog, type Installation, type Session } from "./api"
import { renderPackage, type PackageView } from "./sandbox"

type Module = { source: string; view: PackageView }
type Mounted = { installation: Installation; module: Module | null | undefined }
// Membership can change between identical catalog responses. This value
// belongs to a single browser read and is never sent as authorization.
let catalogGeneration = 0
type Host = {
  catalog: ReturnType<typeof useApiResource<Catalog & { generation: number }>>
  revalidate: () => void
  active: Mounted[]
  retry: (id: string) => void
  changed: () => void
}
const PackageContext = createContext<Host | null>(null)
export const usePackageHost = () => useContext(PackageContext)

const channelName = "ineffable-package-changes"
function reload(session: string) {
  invalidateApiResourceCache(catalogKey(session))
  invalidateApiResourceCache(["owned-channels", session])
  invalidateApiResourceCache(["delegation-plugins", session])
  invalidateApiResourceCache(["plugin-chat-catalog", session])
}

function Activation({ installation, session, publish, locale }: {
  installation: Installation
  session: Session
  locale: string
  publish: (module: Module | null | undefined) => void
}) {
  const load = useEffectEvent(async (signal: AbortSignal) => {
    const owns = captureAuthSession(session.accessToken, session.expectedSessionId)
    const { manifest, revision, digest } = installation
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 10000)
    const stop = () => controller.abort()
    signal.addEventListener("abort", stop)
    try {
      const module = await requestApiJson<{ web: string; revision: string; digest: string }>(
        packageUrl(manifest.id) + "/module?revision=" + encodeURIComponent(revision),
        { ...session, cache: "no-store", signal: controller.signal },
      )
      if (signal.aborted || !owns()) return
      const view = module.revision === revision && module.digest === digest && typeof module.web === "string"
        ? await renderPackage(module.web, installation, locale, null, signal) : null
      if (!signal.aborted && owns()) publish(view ? { source: module.web, view } : null)
    } catch {
      if (!signal.aborted && owns()) publish(null)
    } finally {
      window.clearTimeout(timeout)
      signal.removeEventListener("abort", stop)
    }
  })
  const release = useEffectEvent(() => publish(undefined))
  // The component key is the full lifetime. Re-reading an unchanged catalog
  // does not restart workers or discard an unfinished submission.
  useLayoutEffect(() => {
    const controller = new AbortController()
    queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal) })
    return () => { controller.abort(); release() }
  }, [])
  return null
}

export function PackageHost({ children }: { children: ReactNode }) {
  const { accessToken, currentSessionId } = useAuthSession()
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage || i18n.language
  const session = useMemo(() => ({ accessToken: accessToken ?? "", expectedSessionId: currentSessionId ?? "" }),
    [accessToken, currentSessionId])
  const catalog = useApiResource({
    enabled: Boolean(accessToken && currentSessionId),
    cacheKey: catalogKey(session.expectedSessionId),
    load: useCallback(async () => {
      const generation = ++catalogGeneration
      return { ...await readCatalog(session), generation }
    }, [session]),
  })
  const [modules, setModules] = useState(() => new Map<string, Module | null>())
  const [attempts, setAttempts] = useState(() => new Map<string, number>())
  // Withdraw signed contributions together on an explicit lifecycle change.
  // Keep the catalog visible so an interrupted installation can still be checked.
  const [retired, setRetired] = useState<Catalog | null>(null)
  const onChange = useEffectEvent(() => {
    setRetired(catalog.data)
    reload(session.expectedSessionId)
  })
  const refresh = useCallback(() => {
    // A new focus or explicit recheck supersedes even a pending catalog GET.
    invalidateApiResourceCache(catalogKey(session.expectedSessionId))
  }, [session.expectedSessionId])
  useEffect(() => {
    if (!currentSessionId) return
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(channelName) : null
    if (channel) channel.onmessage = () => onChange()
    const revalidate = () => { if (!document.hidden) void refresh() }
    const timer = window.setInterval(revalidate, 15000)
    window.addEventListener("online", revalidate)
    window.addEventListener("focus", revalidate)
    window.addEventListener("pageshow", revalidate)
    document.addEventListener("visibilitychange", revalidate)
    return () => {
      channel?.close()
      window.clearInterval(timer)
      window.removeEventListener("online", revalidate)
      window.removeEventListener("focus", revalidate)
      window.removeEventListener("pageshow", revalidate)
      document.removeEventListener("visibilitychange", revalidate)
    }
  }, [currentSessionId, refresh])
  function changed() {
    setRetired(catalog.data)
    reload(session.expectedSessionId)
    if (typeof BroadcastChannel !== "function") return
    const sender = new BroadcastChannel(channelName)
    sender.postMessage("changed")
    sender.close()
  }
  function retry(id: string) {
    setAttempts(old => new Map(old).set(id, (old.get(id) ?? 0) + 1))
  }
  const active = (retired === catalog.data ? [] : catalog.data?.installed ?? [])
    .filter(item => !item.builtin && item.enabled && item.approved && item.active)
    .map(installation => {
      const { manifest, revision, digest } = installation
      const key = JSON.stringify([currentSessionId, manifest.id, revision, digest, installation.binding, locale, attempts.get(manifest.id)])
      return { installation, module: modules.get(key), key }
    })
  return <PackageContext.Provider value={{ catalog, active, retry, changed, revalidate: refresh }}>
    {active.filter(({ installation }) => installation.manifest.api_version !== 3)
      .map(({ key, installation }) => <Activation key={key} session={session} locale={locale} installation={installation}
      publish={module => setModules(old => {
        if (module === undefined && !old.has(key)) return old
        const next = new Map(old)
        if (module === undefined) next.delete(key)
        else next.set(key, module)
        return next
      })} />)}
    {children}
  </PackageContext.Provider>
}

export function usePackageLinks(slot: "sidebar" | "panel") {
  const host = usePackageHost()
  const { t } = useTranslation()
  return (host?.active ?? []).flatMap(({ installation, module }) => {
    const { id, slots, permissions } = installation.manifest
    if (!module || !slots.includes(slot)) return []
    if (slot === "sidebar" && isBotPackage(id)) {
      return id === imPackage && permissions.includes("channels.manage")
        ? [{ id: "package:" + imPackage, label: t("channels.title"), path: "/channels" }]
        : []
    }
    return [{
      id: "package:" + id, label: slot === "panel" ? module.view.panel || module.view.title : module.view.title,
      path: slots.includes("page") ? pagePath(id) : detailPath(id),
    }]
  })
}

export function PackagePanel({ close }: { close: () => void }) {
  const links = usePackageLinks("panel")
  return links.map(link => <section key={link.id} data-package-panel={link.id} className="border-t py-2">
    <Link className="text-sm wrap-anywhere hover:underline" to={link.path} onClick={close}>{link.label}</Link>
  </section>)
}

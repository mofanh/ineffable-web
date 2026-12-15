import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { BadgeCheck } from "lucide-react"
import { BotLogo } from "@/features/channels/bot-logo"
import { ErrorState, Notice } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { PluginEntry } from "../plugin-catalog-row"
import { detailPath, officialCatalogKey, readOfficialCatalog, type Catalog, type Session } from "./api"
import { ReleaseFacts, type InstallTarget } from "./install"
import { officialPlans } from "./official-plan"

function runtimeIssueKey(issue?: string | null) {
  switch (issue) {
    case "unsupported_platform": return "official.unsupportedPlatform"
    case "missing_node": return "official.missingNode"
    case "missing_isolator": return "official.missingIsolator"
    default: return "official.runtime"
  }
}

export function useOfficialCatalog({ session, catalog, enabled, selected, blocked, open }: {
  session: Session
  catalog?: Catalog | null
  enabled: boolean
  selected: string | null
  blocked: boolean
  open: (target: InstallTarget) => void
}) {
  const { t } = useTranslation()
  const { accessToken, expectedSessionId } = session
  const resource = useApiResource({
    enabled: enabled && !!catalog?.admin,
    cacheKey: officialCatalogKey(expectedSessionId),
    load: useCallback(() => readOfficialCatalog({ accessToken, expectedSessionId }), [accessToken, expectedSessionId]),
  })
  const store = resource.data
  const plans = store && catalog?.admin ? officialPlans(store, catalog) : []
  const ready = store?.runtime_supported && !resource.error && !resource.isRefreshing
  const disabled = blocked || !ready
  const runtimeWarning = store && !store.runtime_supported ? t(runtimeIssueKey(store.runtime_issue)) : undefined
  const entries: PluginEntry[] = []
  if (store) for (const plan of plans) {
    const { release, current, issue } = plan
    const { manifest } = release
    const { id, name, description, publisher, version } = manifest
    const entryId = "official:" + id
    const status = issue ? t(issue.key, { name: issue.name, limit: issue.limit })
      : current ? t(disabled ? "official.installedVersion" : "official.upgradeFrom", { version: current.manifest.version })
      : disabled ? t("packages.notInstalled")
      : plan.dependencies.length ? t("official.includes", { names: plan.dependencies.map(row => row.manifest.name).join(", ") })
      : t("pluginHub.available")
    entries.push({
      id: entryId, kind: current ? "installed" : "available", version, title: name, description,
      icon: <BotLogo id={id} fallback={<BadgeCheck className="text-teal-700 dark:text-teal-400" />} />, status,
      keywords: [publisher, ...manifest.actions, ...manifest.permissions, ...manifest.dependencies],
      attributes: { "data-official-id": id },
      action: !issue ? <Button size="sm" variant="outline" className="max-md:min-h-11"
        data-official-install={id} disabled={disabled}
        onClick={() => open({ release, current, official: { store, plan } })}>
        {t(current ? "official.upgrade" : "workbenchPlugins.install")}
      </Button> : current && <Button size="sm" variant="outline" asChild className="max-md:min-h-11">
        <Link to={detailPath(id)}>{t("official.manage")}</Link>
      </Button>,
      detail: {
        actions: current && !issue && <Button size="sm" variant="outline" asChild>
          <Link to={detailPath(id)}>{t("official.manage")}</Link>
        </Button>,
        content: selected === entryId && <>
          {issue?.installedId && <Button size="sm" variant="outline" asChild>
            <Link to={detailPath(issue.installedId)}>{t("official.inspectDependency", { name: issue.name })}</Link>
          </Button>}
          <ReleaseFacts release={release} catalog={catalog} official={store} links />
        </>,
      },
    })
  }
  return {
    entries, resource,
    previewError(target: InstallTarget) {
      if (target === "upload" || !target.official) return
      if (runtimeWarning) return runtimeWarning
      const { store: preview, plan } = target.official
      const live = plans.find(row => row.release.manifest.id === target.release.manifest.id)
      if (live?.issue?.limit !== undefined) return t(live.issue.key, { limit: live.issue.limit })
      if (!ready || preview.registry_digest !== store?.registry_digest || !live || !!live.issue ||
        live.release.digest !== target.release.digest || live.dependencies.length !== plan.dependencies.length ||
        live.dependencies.some((row, index) => row.digest !== plan.dependencies[index].digest)) return t("packages.stale")
    },
    feedback: <>
      <ErrorState error={resource.error && t("official.loadFailed")} title={t("official.title")} onRetry={resource.reload} />
      {store && <div className="space-y-3">
        <p className="text-xs wrap-anywhere text-muted-foreground" data-official-source={store.source}>
          {t(store.source === "github" ? "official.github" : "official.bundled", { tag: store.tag })}
        </p>
        {store.warning != null && !resource.error && <Notice tone="warning">
          <div className="flex flex-wrap items-center gap-2">
            {t("official.fallback")}
            <Button type="button" variant="outline" size="sm" disabled={resource.isRefreshing}
              onClick={() => void resource.reload()}>{t("common.retry")}</Button>
          </div>
        </Notice>}
        {runtimeWarning && <Notice tone="warning" className="wrap-anywhere">{runtimeWarning}</Notice>}
      </div>}
    </>,
  }
}

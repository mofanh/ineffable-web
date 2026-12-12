import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { readDelegationPlugins } from "@/features/plugins/delegation-plugin-api"
import type { CapabilityCatalogEntry } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"

export type DelegationScope = { token: string; session: string; providerId: string }

// Management state can explain an absence. Only the current Gateway catalog
// can establish membership. Neither is proof that a job started.
export function DelegationAvailability({ scope, catalog, status }: {
  scope: DelegationScope
  catalog: CapabilityCatalogEntry[]
  status: "idle" | "loading" | "ready" | "error"
}) {
  const { t } = useTranslation()
  const managed = useApiResource({
    cacheKey: ["delegation-plugins", scope.session],
    load: useCallback(() => readDelegationPlugins(scope.token), [scope.token]),
    staleTime: 0,
  })
  const target = managed.data?.targets.find(item => item.provider_id === scope.providerId)
  const plugins = managed.data?.plugins.filter(item => item.provider_id === scope.providerId)
  const available = status === "ready"
    ? catalog.filter(item => item.key.provider_id.startsWith("delegation-plugin/"))
    : []
  const listed = new Set(available.map(item => JSON.stringify([item.key.provider_id, item.key.capability_id])))
  const installations = plugins?.filter(plugin =>
    !listed.has(JSON.stringify(["delegation-plugin/" + plugin.manifest_json.package.id, plugin.manifest_json.tool_name])))
  if (!available.length && !managed.error && !installations?.length && target?.supported !== false) return null
  return <section className="space-y-1 text-xs" data-delegation-availability="">
    <div className="flex justify-between">
      <span>{t("sessionPanel.delegationPlugins")}</span>
      <Link className="text-primary hover:underline" to="/plugins">{t("delegationPlugins.manage")}</Link>
    </div>
    {available.map(item => <div key={item.key.provider_id} className="flex justify-between gap-2 text-muted-foreground">
      <span className="truncate">{item.provider_name}</span><span>{t("delegationPlugins.listed")}</span>
    </div>)}
    {managed.error && <button type="button" onClick={() => void managed.reload()}>
      {t("delegationPlugins.checkFailed")} · {t("common.retry")}
    </button>}
    {!managed.error && target?.supported === false && <p>{t("delegationPlugins.unsupported")}</p>}
    {!managed.error && installations?.map(plugin => {
      const reason = plugin.state !== "installed" ? t(`delegationPlugins.state.${plugin.state}`)
        : !plugin.host_active ? t("delegationPlugins.requiresPackage")
        : !plugin.enabled ? t("delegationPlugins.disabled")
        : !target?.online ? t("delegationPlugins.offline")
        : plugin.installed_on_sandbox === false ? t("delegationPlugins.state.missing")
        : status === "error" ? t("chat.composer.capabilityLoadFailed")
        : status !== "ready" ? t("chat.composer.capabilityLoading")
        : t("delegationPlugins.absent")
      return <div key={plugin.plugin_id} className="flex items-center justify-between gap-2 text-muted-foreground">
        <span className="truncate">{plugin.manifest_json.display_name}</span><span>{reason}</span>
      </div>
    })}
  </section>
}

import { useCallback } from "react"
import { Link } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { ErrorState, FormSection } from "@/components/app"
import { Button } from "@/components/ui/button"
import { isSocket, matchesAdapter, migrationTarget, onebotPackage } from "@/features/channels/adapters"
import { listConnections } from "@/features/channels/api"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { Installation, Session } from "./api"

export function ConnectionSummary({ installation, session }: { installation: Installation; session: Session }) {
  const { t } = useTranslation()
  const { permissions, id, channel } = installation.manifest
  const adapter = permissions.includes("channels.adapter")
  const enabled = adapter || permissions.includes("channels.manage")
  const { accessToken, expectedSessionId } = session
  const resource = useApiResource({
    enabled, cacheKey: ["owned-channels", expectedSessionId], staleTime: 0,
    load: useCallback(() => listConnections(accessToken, expectedSessionId), [accessToken, expectedSessionId]),
  })
  if (!enabled) return null
  const rows = resource.data?.filter(connection => !adapter || (migrationTarget(connection.protocol) ?? connection.protocol) === id)
  const active = rows?.filter(row => adapter
    ? matchesAdapter(row, { revision: installation.revision, transport: channel?.transport ?? "" })
    : row.adapter_active && row.package_revision && !migrationTarget(row.protocol))
  const sockets = rows?.filter(row => isSocket(row) || migrationTarget(row.protocol) === onebotPackage)
  return <FormSection title={t("channels.title")}>
    <ErrorState error={resource.error} onRetry={resource.reload} />
    {rows && active && sockets && <p className="text-sm text-muted-foreground">
      {id !== onebotPackage && (rows.length > sockets.length || !sockets.length) && t("packages.connections", {
        total: rows.length - sockets.length, bound: rows.filter(row => !isSocket(row) && row.owner_external_id).length,
        enabled: active.filter(row => !isSocket(row) && row.enabled).length, verified: rows.filter(row => row.webhook_verified_at).length,
      })}
      {(id === onebotPackage || sockets.length > 0) && <span className="block">{t("channels.socketConnections", {
        total: sockets.length, bound: sockets.filter(row => row.owner_external_id).length, enabled: active.filter(row => isSocket(row) && row.enabled).length,
        connected: active.filter(row => isSocket(row) && row.enabled && row.connected).length,
      })}</span>}
    </p>}
    {channel?.transport === "qqbot" && active?.some(row => !row.webhook_verified_at) &&
      <p className="text-sm">{t("channels.checkCallback")}</p>}
    {id === onebotPackage && active?.some(row => !row.enabled) &&
      <p className="text-sm">{t("channels.socketHint")}</p>}
    <Button asChild variant="outline"><Link to={adapter ? "/channels?adapter=" + encodeURIComponent(id) : "/channels"}>
      {t("packages.manage")}
    </Link></Button>
  </FormSection>
}

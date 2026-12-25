import { useCallback } from "react"
import { Link } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { ErrorState, FormSection } from "@/components/app"
import { Button } from "@/components/ui/button"
import { botPath, isSocket, isStream, isWebhook, matchesAdapter, onebotPackage } from "@/features/channels/adapters"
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
  const rows = resource.data?.filter(connection => !adapter || connection.protocol === id)
  const active = rows?.filter(row => adapter
    ? matchesAdapter(row, { revision: installation.revision, transport: channel?.transport ?? "" })
    : row.adapter_active && row.package_revision)
  const sockets = rows?.filter(isSocket)
  const hooks = rows?.filter(isWebhook)
  const streams = rows?.filter(isStream)
  return <FormSection title={t("channels.title")}>
    <ErrorState error={resource.error} onRetry={resource.reload} />
    {rows && active && sockets && hooks && streams && <p className="text-sm text-muted-foreground">
      {id !== onebotPackage && (hooks.length > 0 || rows.length === 0) && t("packages.connections", {
        total: hooks.length, bound: hooks.filter(row => row.owner_external_id).length,
        enabled: active.filter(row => isWebhook(row) && row.enabled).length, verified: hooks.filter(row => row.webhook_verified_at).length,
      })}
      {streams.length > 0 && <span className="block">{t("bots.streamSummary", {
        total: streams.length, connected: active.filter(row => isStream(row) && row.connected).length,
      })}</span>}
      {(id === onebotPackage || sockets.length > 0) && <span className="block">{t("channels.socketConnections", {
        total: sockets.length, bound: sockets.filter(row => row.owner_external_id).length, enabled: active.filter(row => isSocket(row) && row.enabled).length,
        connected: active.filter(row => isSocket(row) && row.enabled && row.connected).length,
      })}</span>}
    </p>}
    {channel?.transport === "qqbot" && active?.some(row => isWebhook(row) && !row.webhook_verified_at) &&
      <p className="text-sm">{t("channels.checkCallback")}</p>}
    {id === onebotPackage && active?.some(row => !row.enabled) &&
      <p className="text-sm">{t("channels.socketHint")}</p>}
    <Button asChild variant="outline"><Link to={botPath(adapter ? id : "")}>
      {t("packages.manage")}
    </Link></Button>
  </FormSection>
}

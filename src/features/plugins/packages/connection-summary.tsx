import { useCallback } from "react"
import { Link } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { ErrorState, FormSection } from "@/components/app"
import { Button } from "@/components/ui/button"
import { listConnections } from "@/features/channels/api"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { Installation, Session } from "./api"

export function ConnectionSummary({ installation, session }: { installation: Installation; session: Session }) {
  const { t } = useTranslation()
  const { permissions, id } = installation.manifest
  const adapter = permissions.includes("channels.adapter")
  const enabled = adapter || permissions.includes("channels.manage")
  const { accessToken, expectedSessionId } = session
  const resource = useApiResource({
    enabled, cacheKey: ["owned-channels", expectedSessionId], staleTime: 0,
    load: useCallback(() => listConnections(accessToken, expectedSessionId), [accessToken, expectedSessionId]),
  })
  if (!enabled) return null
  const rows = resource.data?.filter(connection => adapter ? connection.protocol === id : connection.protocol !== "onebot_v11")
  return <FormSection title={t("channels.title")}>
    <ErrorState error={resource.error} onRetry={resource.reload} />
    {rows && <p className="text-sm text-muted-foreground">{t("packages.connections", {
      total: rows.length, bound: rows.filter(row => row.owner_external_id).length,
      enabled: rows.filter(row => row.enabled && row.adapter_active !== false).length, verified: rows.filter(row => row.webhook_verified_at).length,
    })}</p>}
    <Button asChild variant="outline"><Link to={adapter ? "/channels?adapter=" + encodeURIComponent(id) : "/channels"}>
      {t("packages.manage")}
    </Link></Button>
  </FormSection>
}

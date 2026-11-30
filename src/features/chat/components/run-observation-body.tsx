import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import type { RunObservationDetailItem } from "@/features/chat/api/chat-api"

export function RunObservationBody({ item }: { item: RunObservationDetailItem }) {
  const { t } = useTranslation()
  if (item.restricted) return <p className="text-xs text-muted-foreground">{t("trajectory.restrictedBody")}</p>

  return <div className="min-w-0 space-y-2">
    {(item.truncated || item.redacted) && <div className="flex flex-wrap gap-1">
      {item.truncated && <Badge variant="outline">{t("trajectory.bodyTruncated")}</Badge>}
      {item.redacted && <Badge variant="outline">{t("trajectory.redacted")}</Badge>}
    </div>}
    <pre className="max-h-80 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 font-mono text-xs [overflow-wrap:anywhere]">
      {item.body || t("trajectory.emptyBody")}
    </pre>
  </div>
}

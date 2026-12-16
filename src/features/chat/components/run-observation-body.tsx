import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import type { RunObservationDetailItem } from "@/features/chat/api/chat-api"

function RuntimeContextUpdate({ body, update }: {
  body: string
  update: NonNullable<RunObservationDetailItem["context_update"]>
}) {
  const { t } = useTranslation()
  const bytes = new TextEncoder().encode(body)
  const decode = new TextDecoder("utf-8", { ignoreBOM: true })
  return <div data-runtime-context-update className="min-w-0 max-h-80 space-y-3 overflow-auto rounded-lg bg-muted/50 p-3 text-xs">
    {update.sections.length > 0 && <div className="space-y-2">
      <p className="text-muted-foreground">{t("chat.contextRecords.updatedSections")}</p>
      <dl className="space-y-2">
        {update.sections.map(({ id, start, end }) => <div key={start} data-context-section={id}>
          <dt className="break-all font-mono text-muted-foreground">{id}</dt>
          <dd className="mt-0.5 whitespace-pre-wrap font-mono [overflow-wrap:anywhere]">
            {start < bytes.length ? decode.decode(bytes.subarray(start, end)) : t("chat.contextRecords.sectionNotRetained")}
          </dd>
        </div>)}
      </dl>
    </div>}
    {update.removed_ids.length > 0 && <div className="space-y-1">
      <p className="text-muted-foreground">{t("chat.contextRecords.removedSections")}</p>
      <ul data-removed-context-sections className="space-y-1 break-all font-mono">
        {update.removed_ids.map((id, index) => <li key={index}>{id}</li>)}
      </ul>
    </div>}
    {update.truncated && <p className="text-muted-foreground">{t("chat.contextRecords.sectionsTruncated")}</p>}
  </div>
}

export function RunObservationBody({ item, raw = false }: { item: RunObservationDetailItem; raw?: boolean }) {
  const { t } = useTranslation()
  if (item.restricted) return <p className="text-xs text-muted-foreground">{t("trajectory.restrictedBody")}</p>
  const contextUpdate = !raw && item.kind === "RuntimePromptUpdate" ? item.context_update : undefined

  return <div className="min-w-0 space-y-2">
    {(item.truncated || item.redacted) && <div className="flex flex-wrap gap-1">
      {item.truncated && <Badge variant="outline">{t("trajectory.bodyTruncated")}</Badge>}
      {item.redacted && <Badge variant="outline">{t("trajectory.redacted")}</Badge>}
    </div>}
    {contextUpdate ? <RuntimeContextUpdate body={item.body} update={contextUpdate} /> :
      <pre className="max-h-80 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 font-mono text-xs [overflow-wrap:anywhere]">
        {item.body || t("trajectory.emptyBody")}
      </pre>}
  </div>
}

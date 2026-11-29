import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowUpRightIcon, ChevronRightIcon, ListCollapseIcon, LogInIcon } from "lucide-react"
import { OpenResource } from "@/app/dsh/resource-actions"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import type { ContextRecord } from "../model/context-records"

export function ContextRecordPageRow({ onLoad }: { onLoad: () => Promise<void> }) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  async function load() {
    setLoading(true)
    try {
      await onLoad()
    } finally {
      setLoading(false)
    }
  }
  return <button type="button" disabled={loading} aria-busy={loading}
    className="rounded-md py-1.5 text-sm text-muted-foreground hover:text-foreground"
    onClick={() => void load()}>{t("chat.contextRecords.loadOlder")}</button>
}

export function ContextRecordRow({ record }: { record: ContextRecord }) {
  const { t, i18n } = useTranslation()
  const data = record.data
  if (record.kind === "injection") {
    const sources = Array.isArray(data.sources) ? data.sources : []
    return <details data-context-record={record.id} className="group/context py-1 text-sm text-muted-foreground">
      <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2 rounded-md py-1.5 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <LogInIcon size={14} aria-hidden="true" />
        <span>{t("chat.contextRecords.injected")}</span>
        <span className="tabular-nums">{t("chat.contextRecords.sourceCount", { count: data.source_count ?? sources.length })}</span>
        <ChevronRightIcon size={13} aria-hidden="true" className="group-open/context:rotate-90" />
      </summary>
      <ul className="space-y-1 py-1 ps-6">
        {sources.slice(0, 32).map((source, index) => {
          const label = t(`chat.contextRecords.sources.${source.kind}`, { defaultValue: t("chat.contextRecords.sources.runtime_instruction") })
          const file = source.workspace_file
          return <li key={index} className="flex flex-wrap items-center gap-x-2">
            <span>{label}</span>
            {file && [file.workspace_id, file.object_id, file.version_id].every(isWorkspaceResourceId) &&
              <OpenResource target={{ kind: "document", workspace: file.workspace_id, object: file.object_id, version: file.version_id }}
                className="inline-flex items-center gap-1 rounded py-1 text-xs hover:text-foreground hover:underline">
                {t("chat.contextRecords.openVersion")} <ArrowUpRightIcon size={12} aria-hidden="true" />
              </OpenResource>}
          </li>
        })}
      </ul>
    </details>
  }

  const title = t(data.changed === false ? "chat.contextRecords.noChange" : data.manual ? "chat.contextRecords.manualCompleted" : "chat.contextRecords.compacted")
  const format = new Intl.NumberFormat(i18n.resolvedLanguage, { notation: "compact", maximumFractionDigits: 1 })
  const estimate = typeof data.tokens_before === "number" && typeof data.tokens_after === "number"
    ? t("chat.contextRecords.estimatedTokens", { before: format.format(data.tokens_before), after: format.format(data.tokens_after) }) : null
  const content = <>
    <ListCollapseIcon size={14} aria-hidden="true" className="shrink-0" />
    <span>{title}</span>
    {estimate && <span className="tabular-nums">{estimate}</span>}
  </>
  const className = "inline-flex min-w-0 flex-wrap items-center gap-x-2 rounded-md py-1.5 text-sm text-muted-foreground"
  return <div className="py-1" data-context-record={record.id}>
    {record.summary_available
      ? <OpenResource target={{ kind: "compaction", conversation: record.conversation_id, record: record.id }}
          className={className + " hover:text-foreground"} aria-label={title + " · " + t("chat.contextRecords.openSummary")}>
          {content}<ChevronRightIcon size={13} aria-hidden="true" />
        </OpenResource>
      : <span className={className}>{content}</span>}
  </div>
}

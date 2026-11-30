import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowDownToLineIcon, ArrowUpRightIcon, ChevronDownIcon, ChevronRightIcon, ListCollapseIcon } from "lucide-react"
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
    const recorded = Array.isArray(data.sources) ? data.sources : []
    const sources = recorded.slice(0, 32)
    const omitted = Math.max(recorded.length, data.source_count ?? 0) - sources.length
    const title = <><ArrowDownToLineIcon size={14} aria-hidden="true" className="me-1.5 shrink-0" />{t("chat.contextRecords.injected")}</>
    if (!sources.length && !omitted) return <div data-context-record={record.id} className="chat-context-source">{title}</div>

    return <details data-context-record={record.id} className="group/context">
      <summary className="chat-process-disclosure list-none rounded-sm [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDownIcon size={13} aria-hidden="true" className="ms-1 shrink-0 motion-safe:transition-transform group-open/context:rotate-180" />
      </summary>
      <ul className="pt-1">
        {sources.map((source, index) => {
          const label = t(`chat.contextRecords.sources.${source.kind}`, { defaultValue: t("chat.contextRecords.sources.runtime_instruction") })
          const file = source.workspace_file
          return <li key={index} className="chat-context-source">
            <ArrowDownToLineIcon size={14} aria-hidden="true" className="me-1.5 shrink-0" />
            <span className="shrink-0">{t("chat.contextRecords.injection")}</span>
            <span className="chat-process-meta">
              {file && [file.workspace_id, file.object_id, file.version_id].every(isWorkspaceResourceId)
                ? <OpenResource target={{ kind: "document", workspace: file.workspace_id, object: file.object_id, version: file.version_id }}
                    aria-label={`${label} · ${t("chat.contextRecords.openVersion")}`} title={t("chat.contextRecords.openVersion")}
                    className="inline-flex min-w-0 items-center gap-1 rounded-sm hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                    <span className="chat-process-ellipsis">{label}</span><ArrowUpRightIcon size={12} aria-hidden="true" className="shrink-0" />
                  </OpenResource>
                : <span className="chat-process-ellipsis">{label}</span>}
            </span>
          </li>
        })}
        {omitted > 0 && <li className="chat-context-source ps-5">{t("chat.contextRecords.omittedSources", { count: omitted })}</li>}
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

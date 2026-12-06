import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronDownIcon, ChevronRightIcon, ListCollapseIcon } from "lucide-react"
import { IconContextInjectionOutlineRegular } from "@/app/dsh/document-primitives.js"
import { OpenResource } from "@/app/dsh/resource-actions"
import type { ContextRecord } from "../model/context-records"
import { ContextInjectionSourceRow } from "./context-injection-source-row"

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

function ContextInjectionRow({ record, accessToken }: { record: ContextRecord; accessToken?: string | null }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const data = record.data
  const recorded = Array.isArray(data.sources) ? data.sources : []
  const sources = recorded.slice(0, 32)
  const omitted = Math.max(recorded.length, data.source_count ?? 0) - sources.length
  const title = <><IconContextInjectionOutlineRegular size={14} className="me-1.5 shrink-0" />{t("chat.contextRecords.injected")}</>
  if (!sources.length && !omitted) return <div data-context-record={record.id} className="chat-context-source">{title}</div>

  return <details data-context-record={record.id} className="group/context" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="chat-process-disclosure list-none rounded-sm [&::-webkit-details-marker]:hidden">
      {title}
      <ChevronDownIcon size={13} aria-hidden="true" className="ms-1 shrink-0 motion-safe:transition-transform group-open/context:rotate-180" />
    </summary>
    {open && <ul className="pt-1">
      {sources.map((source, index) => <ContextInjectionSourceRow key={index} record={record} source={source} index={index} accessToken={accessToken} />)}
      {omitted > 0 && <li className="chat-context-source ps-5">{t("chat.contextRecords.omittedSources", { count: omitted })}</li>}
      {sources.length > 0 && !data.model_request_id && <li className="chat-context-source ps-5">{t("chat.contextRecords.bodyNotRecorded")}</li>}
    </ul>}
  </details>
}

export function ContextRecordRow({ record, accessToken }: { record: ContextRecord; accessToken?: string | null }) {
  const { t, i18n } = useTranslation()
  const data = record.data
  if (record.kind === "injection") return <ContextInjectionRow key={record.id} record={record} accessToken={accessToken} />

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

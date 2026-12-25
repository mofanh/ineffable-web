import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronRightIcon } from "lucide-react"
import { OpenResource } from "@/app/dsh/resource-actions"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import type { useRunObservationAccess } from "../use-run-observation-access"
import type { ContextRecord } from "../model/context-records"
import { ContextInjectionAccess, isObservationAccessLost } from "./context-injection-access"
import { InjectionBody, injectionLocation, injectionRequest, injectionSourceLabel } from "./context-injection-source-row"
import { getRunObservations } from "@/features/chat/api/chat-api"
import { useApiResource } from "@/lib/app/use-api-resource"
import { ToolExposureDetails, previousPreparedRecords } from "./tool-exposure-details"
import { RunObservationDetail } from "./run-observation-detail"

type Props = {
  record: ContextRecord
  accessToken: string | null
  inspection: ReturnType<typeof useRunObservationAccess>
  tab: string
  preview(): void
}

// Only the selected record gets a reader. Never put snapshot text in the ledger or search index.
export function TrajectoryContextDetail({ record, accessToken, inspection, tab, preview }: Props) {
  const { t } = useTranslation()
  const access = useContext(ContextInjectionAccess)
  const [revision] = useState(access?.revision)
  const request = injectionRequest(record)
  const sources = Array.isArray(record.data.sources) ? record.data.sources.slice(0, 32) : []
  const count = Math.max(sources.length, record.data.source_count ?? 0)
  const [selected, select] = useState(() => {
    // The current update is useful even when the catalog text is redacted.
    const update = sources.findIndex((source, i) => source.kind === "runtime_context_update" && injectionLocation(record, source, i))
    if (update >= 0) return update
    const prompt = sources.findIndex((source, i) => source.kind !== "tool_catalog" && injectionLocation(record, source, i))
    return prompt >= 0 ? prompt : Math.max(0, sources.findIndex((source, i) => injectionLocation(record, source, i)))
  })
  const list = useRef<HTMLDivElement>(null)
  const current = sources[selected]
  const location = current && injectionLocation(record, current, selected)
  const file = current?.workspace_file
  const allowed = inspection.status === "allowed" && access && revision === access.revision && revision.conversationId === record.conversation_id
  const modelInput = tab === "rendered"
  const register = access?.registerBody
  const observe = Boolean(modelInput && request && allowed && accessToken)
  useEffect(() => observe ? register?.() : undefined, [observe, register])

  useLayoutEffect(() => {
    const container = list.current
    const button = container?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (!button || !container) return
    // Only scroll this list. A new update may be the last of 32 sources.
    const bounds = container.getBoundingClientRect()
    const active = button.getBoundingClientRect()
    if (active.bottom > bounds.bottom) container.scrollTop += active.bottom - bounds.bottom
    else if (active.top < bounds.top) container.scrollTop += active.top - bounds.top
  }, [selected, modelInput])

  let body
  if (!request) {
    body = <p role="status">{t("chat.contextRecords.unlinkedRequest")}</p>
  } else if (!modelInput && !location) {
    body = <p role="status">{t("chat.contextRecords.bodyNotRecorded")}</p>
  } else if (inspection.status === "loading") {
    body = <p role="status">{t("common.loading")}</p>
  } else if (inspection.status === "unavailable") {
    body = <p role="status">{t("chat.contextRecords.bodyUnavailable")}
      <button className="ms-2 underline" type="button" onClick={() => void inspection.retry()}>{t("common.retry")}</button>
    </p>
  } else if (!allowed || !accessToken) {
    body = <p role="status">{t("chat.contextRecords.bodyForbidden")}</p>
  } else if (modelInput) {
    body = <RunObservationDetail accessToken={accessToken} conversationId={record.conversation_id} {...request}
      attempt={0} onAccessDenied={() => access.revoke(revision)} />
  } else if (location) {
    body = <InjectionBody key={JSON.stringify(location)} {...location} accessToken={accessToken}
      access={access} conversationId={record.conversation_id} raw={tab === "raw"}
      supplement={current.kind === "tool_catalog" && tab !== "raw" &&
        <ContextTools conversation={record.conversation_id} accessToken={accessToken} {...request} />}
      sourceVersion={injectionSourceLabel(current, t).sourceVersion} />
  }

  return <div data-context-record={record.id} className="min-w-0 space-y-3 px-3.5 py-3 text-xs text-muted-foreground">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium text-foreground">
        {modelInput ? t("workbench.modelObservation") : t("chat.contextRecords.sourceCount", { count })}
      </h3>
      {!modelInput && request && allowed && <button type="button" onClick={preview}
        className="inline-flex items-center gap-0.5 rounded-sm text-primary hover:underline">
        {t("chat.contextRecords.previewRequest")}<ChevronRightIcon size={13} />
      </button>}
    </div>
    {!modelInput && sources.length > 0 && <>
      <div ref={list} className="max-h-48 space-y-0.5 overflow-y-auto" role="group" aria-label={t("chat.contextRecords.injection")}>
        {sources.map((source, index) => {
          const { label } = injectionSourceLabel(source, t)
          return <button key={index} type="button" aria-pressed={selected === index}
            title={label} aria-label={t("chat.contextRecords.injection") + " · " + label}
            onClick={() => select(index)}
            className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-start hover:bg-muted aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground">
            <span className="w-4 shrink-0 text-center tabular-nums text-muted-foreground">{index + 1}</span>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {selected === index && <ChevronRightIcon size={13} aria-hidden="true" />}
          </button>
        })}
      </div>
      {count > sources.length && <p>{t("chat.contextRecords.omittedSources", { count: count - sources.length })}</p>}
      {file && [file.workspace_id, file.object_id, file.version_id].every(isWorkspaceResourceId) &&
        <OpenResource className="underline underline-offset-4" target={{ kind: "document",
          workspace: file.workspace_id, object: file.object_id, version: file.version_id }}>
          {t("chat.contextRecords.openVersion")}
        </OpenResource>}
    </>}
    {body}
  </div>
}

// A catalog body can be redacted. The authorized prepared record is the only
// source of tool names and costs. Advance bounded pages only on explicit request.
function ContextTools({ conversation, accessToken, runId, requestId, epoch }: {
  conversation: string; accessToken: string; runId: string; requestId: string; epoch: number
}) {
  const { t } = useTranslation()
  const access = useContext(ContextInjectionAccess)
  const [cursor, setCursor] = useState<string>()
  const load = useCallback(async () => {
    const page = await getRunObservations(accessToken, conversation, runId, cursor, false, access?.revision)
    if (page.conversation_id !== conversation || page.run_id !== runId || (cursor && page.next_cursor === cursor)) throw new Error("observation_scope_mismatch")
    const record = page.records.find(row =>
      row.stage === "prepared" && row.execution_epoch === epoch && row.request_id === requestId)
    const previous = record && previousPreparedRecords(page.records).get(record.seq)
    return { record, previous, next: page.next_cursor }
  }, [accessToken, conversation, runId, cursor, epoch, requestId, access?.revision])
  const { data, error, reload } = useApiResource({ load })
  const denied = error && isObservationAccessLost(error.status)
  useEffect(() => { if (denied) access?.revoke(access.revision) }, [access, denied])
  if (error) return denied ? null : <button type="button" className="underline" onClick={() => void reload()}>
    {t("trajectory.exposure.title")} · {t("common.retry")}
  </button>
  if (!data) return <p role="status">{t("common.loading")}</p>
  if (data.record) return <ToolExposureDetails current={data.record} previous={data.previous} initiallyOpen />
  const next = data.next
  return next ? <button type="button" className="underline" onClick={() => setCursor(next)}>
    {t("trajectory.exposure.title")} · {t("trajectory.next")}
  </button> : null
}

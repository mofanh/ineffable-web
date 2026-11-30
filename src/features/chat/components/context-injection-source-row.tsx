import { useCallback, useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowDownToLineIcon, ArrowUpRightIcon, ChevronDownIcon } from "lucide-react"
import { OpenResource } from "@/app/dsh/resource-actions"
import { getRunObservationDetail } from "@/features/chat/api/chat-api"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { useApiResource } from "@/lib/app/use-api-resource"
import { cn } from "@/lib/utils"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import type { ContextRecord, ContextSource } from "../model/context-records"
import { RunObservationBody } from "./run-observation-body"

function InjectionBody({ id, accessToken, conversationId, runId, epoch, requestId, itemId, index }: {
  id: string
  accessToken: string
  conversationId: string
  runId: string
  epoch: number
  requestId: string
  itemId: string
  index: number
}) {
  const { t } = useTranslation()
  const load = useCallback(async () => {
    const ownsSession = captureAuthSession(accessToken)
    const page = await getRunObservationDetail(accessToken, conversationId, runId, {
      request_id: requestId, execution_epoch: epoch, section: "input", attempt: 0, item_offset: index,
    })
    const item = page.items?.[0]
    return {
      ownsSession,
      expired: page.coverage === "expired",
      item: page.request_id === requestId && page.execution_epoch === epoch && page.section === "input" &&
        page.coverage === "partial" && item?.id === itemId && item.comparable === true && typeof item.body === "string" ? item : null,
    }
  }, [accessToken, conversationId, runId, epoch, requestId, itemId, index])
  const { data, error, reload } = useApiResource({ load })
  const snapshot = data?.ownsSession() ? data : null
  const denied = error?.status === 401 || error?.status === 403

  return <div id={id} data-context-injection-body className="chat-context-source-body text-xs text-muted-foreground">
    {error ? <p role="status">
      {t(denied ? "chat.contextRecords.bodyForbidden" : "chat.contextRecords.bodyUnavailable")}
      {!denied && <button type="button" className="ms-2 rounded-sm underline hover:text-foreground" onClick={() => void reload()}>
        {t("common.retry")}
      </button>}
    </p> : !snapshot ? <p role="status">{t("common.loading")}</p>
      : snapshot.item ? <RunObservationBody item={snapshot.item} />
      : <p role="status">{t(snapshot.expired ? "chat.contextRecords.bodyExpired" : "chat.contextRecords.bodyNotRecorded")}</p>}
  </div>
}

export function ContextInjectionSourceRow({ record, source, index, accessToken }: {
  record: ContextRecord
  source: ContextSource
  index: number
  accessToken?: string | null
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const id = useId()
  const label = t(`chat.contextRecords.sources.${source.kind}`, { defaultValue: t("chat.contextRecords.sources.runtime_instruction") })
  const title = t("chat.contextRecords.injection")
  const file = source.workspace_file
  const runId = record.run_id
  const epoch = record.execution_epoch
  const requestId = record.data.model_request_id
  const itemId = source.observation_item_id
  const inspectable = accessToken && isWorkspaceResourceId(runId) && typeof epoch === "number" &&
    Number.isSafeInteger(epoch) && epoch >= 0 && typeof requestId === "string" && requestId.length > 0 &&
    typeof itemId === "string" && itemId.length > 0
  const versionLink = file && [file.workspace_id, file.object_id, file.version_id].every(isWorkspaceResourceId) &&
    <OpenResource target={{ kind: "document", workspace: file.workspace_id, object: file.object_id, version: file.version_id }}
      aria-label={`${label} · ${t("chat.contextRecords.openVersion")}`} title={t("chat.contextRecords.openVersion")}
      className={cn("inline-flex min-w-0 items-center gap-1 rounded-sm hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring",
        inspectable && "size-6 justify-center")}>
      {!inspectable && <span className="chat-process-ellipsis">{label}</span>}
      <ArrowUpRightIcon size={12} aria-hidden="true" className="shrink-0" />
    </OpenResource>

  return <li className="min-w-0">
    <div className="chat-context-source">
      {inspectable ? <>
        <button type="button" className="chat-process-disclosure chat-context-source-trigger rounded-sm"
          aria-label={`${title} · ${label}`} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
          <span className="chat-process-row-icon" aria-hidden="true">
            <ArrowDownToLineIcon className="chat-process-row-symbol" />
            <ChevronDownIcon className="chat-process-row-chevron" />
          </span>
          <span className="shrink-0">{title}</span>
          <span className="chat-process-meta"><span className="chat-process-ellipsis">{label}</span></span>
        </button>
        {versionLink && <span className="ms-1.5 inline-flex shrink-0">{versionLink}</span>}
      </> : <>
        <ArrowDownToLineIcon size={14} aria-hidden="true" className="me-1.5 shrink-0" />
        <span className="shrink-0">{title}</span>
        <span className="chat-process-meta">{versionLink || <span className="chat-process-ellipsis">{label}</span>}</span>
      </>}
    </div>
    {inspectable && open && <InjectionBody key={JSON.stringify([record.id, runId, epoch, requestId, itemId, index])}
      id={id} accessToken={accessToken} conversationId={record.conversation_id} runId={runId} epoch={epoch}
      requestId={requestId} itemId={itemId} index={index} />}
  </li>
}

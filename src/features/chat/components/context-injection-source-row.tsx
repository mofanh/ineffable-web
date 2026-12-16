import type { TFunction } from "i18next"
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ContextType, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { ArrowUpRightIcon } from "lucide-react"
import { IconContextInjectionOutlineRegular } from "@/app/dsh/document-primitives.js"
import { OpenResource } from "@/app/dsh/resource-actions"
import { getRunObservationDetail } from "@/features/chat/api/chat-api"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useApiResource } from "@/lib/app/use-api-resource"
import { cn } from "@/lib/utils"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import type { ContextRecord, ContextSource } from "../model/context-records"
import { ChatProcessRowIcon } from "./chat-process-row-icon"
import { ContextInjectionAccess, isObservationAccessLost } from "./context-injection-access"
import { RunObservationBody } from "./run-observation-body"

type BodyLocation = {
  accessToken: string
  conversationId: string
  runId: string
  epoch: number
  requestId: string
  itemId: string
  offset: number
  runtimeUpdate: boolean
  supplement?: ReactNode
  raw?: boolean
  sourceVersion?: string
}

type BodyAccess = NonNullable<ContextType<typeof ContextInjectionAccess>>

function InjectionBodyContent({ accessToken, conversationId, runId, epoch, requestId, itemId, offset, runtimeUpdate, sourceVersion, raw, supplement, access }: BodyLocation & { access: BodyAccess }) {
  const { t } = useTranslation()
  const inFlight = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    const ownsSession = captureAuthSession(accessToken)
    const controller = new AbortController()
    inFlight.current?.abort()
    inFlight.current = controller
    try {
      const page = await getRunObservationDetail(accessToken, conversationId, runId, {
        request_id: requestId, execution_epoch: epoch, section: "input", attempt: 0, item_offset: offset,
      }, controller.signal)
      const item = page.items?.[0]
      const matchesSource = item?.restricted === true || (runtimeUpdate ? item?.kind === "RuntimePromptUpdate" : item?.comparable === true)
      return {
        ownsSession,
        expired: page.coverage === "expired",
        item: page.request_id === requestId && page.execution_epoch === epoch && page.section === "input" &&
          page.coverage === "partial" && item?.id === itemId && matchesSource && typeof item.body === "string" ? item : null,
      }
    } catch (error) {
      if (!controller.signal.aborted && ownsSession() && isObservationAccessLost(normalizeAppError(error).status)) access.revoke(access.revision)
      throw error
    } finally {
      if (inFlight.current === controller) inFlight.current = null
    }
  }, [access, accessToken, conversationId, runId, epoch, requestId, itemId, offset, runtimeUpdate])
  useLayoutEffect(() => () => { inFlight.current?.abort() }, [load])
  const { data, error, reload } = useApiResource({ load })
  const snapshot = data?.ownsSession() ? data : null
  const needsAccessCheck = !error && (!data || Boolean(snapshot?.item))
  const registerBody = access.registerBody
  useEffect(() => needsAccessCheck ? registerBody() : undefined, [needsAccessCheck, registerBody])

  if (error) {
    const denied = isObservationAccessLost(error.status)
    return <p role="status">{t(denied ? "chat.contextRecords.bodyForbidden" : "chat.contextRecords.bodyUnavailable")}
      {!denied && <button type="button" className="ms-2 rounded-sm underline hover:text-foreground" onClick={() => void reload()}>{t("common.retry")}</button>}
    </p>
  }
  if (!snapshot) return <p role="status">{t("common.loading")}</p>
  if (snapshot.item) return <>
    {sourceVersion && !snapshot.item.restricted && <p className="mb-1.5 break-all">
      {t("chat.contextRecords.sourceVersion", { version: sourceVersion })}
    </p>}
    {!snapshot.item.restricted && supplement}
    <RunObservationBody item={snapshot.item} raw={raw} />
  </>
  return <p role="status">{t(snapshot.expired ? "chat.contextRecords.bodyExpired" : "chat.contextRecords.bodyNotRecorded")}</p>
}

export function InjectionBody({ id, access, ...location }: BodyLocation & { id?: string; access: BodyAccess }) {
  const { t } = useTranslation()
  const [openedWith] = useState(access.revision)
  return <div id={id} data-context-injection-body className={cn("text-xs text-muted-foreground", id && "chat-context-source-body")}>
    {openedWith === access.revision ? <InjectionBodyContent {...location} access={access} />
      : <p role="status">{t("chat.contextRecords.bodyForbidden")}</p>}
  </div>
}

export function injectionRequest(record: ContextRecord) {
  const runId = record.run_id
  const epoch = record.execution_epoch
  const requestId = record.data.model_request_id
  if (!isWorkspaceResourceId(runId) || typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 0 ||
    typeof requestId !== "string" || !requestId) return null
  return { runId, epoch, requestId }
}

export function injectionLocation(record: ContextRecord, source: ContextSource, index: number) {
  const request = injectionRequest(record)
  if (!request) return null
  const { runId, epoch, requestId } = request
  const itemId = source.observation_item_id
  const runtimeUpdate = source.kind === "runtime_context_update"
  const offset = runtimeUpdate ? source.observation_item_offset : index
  if (typeof itemId !== "string" || !itemId || typeof offset !== "number" ||
    !Number.isSafeInteger(offset) || offset < 0 || offset >= 256) return null
  return { runId, epoch, requestId, itemId, offset, runtimeUpdate }
}

export function injectionSourceLabel(source: ContextSource, t: TFunction) {
  const sandboxRule = source.kind === "sandbox_project_rule"
  const label = (sandboxRule || source.kind === "workspace_rule") && typeof source.source_name === "string" && source.source_name.trim()
    ? source.source_name : t(`chat.contextRecords.sources.${source.kind}`, { defaultValue: t("chat.contextRecords.sources.runtime_instruction") })
  const sourceVersion = sandboxRule && typeof source.source_version === "string" ? source.source_version : undefined
  return { label, sourceVersion }
}

export function ContextInjectionSourceRow({ record, source, index, accessToken }: {
  record: ContextRecord
  source: ContextSource
  index: number
  accessToken?: string | null
}) {
  const { t } = useTranslation()
  const access = useContext(ContextInjectionAccess)
  const [open, setOpen] = useState(false)
  const id = useId()
  const { label, sourceVersion } = injectionSourceLabel(source, t)
  const sourceTitle = sourceVersion
    ? `${label} · ${t("chat.contextRecords.sourceVersion", { version: sourceVersion.slice(0, 12) })}` : label
  const title = t("chat.contextRecords.injection")
  const file = source.workspace_file
  const location = injectionLocation(record, source, index)
  const inspectable = location && access && access.revision.conversationId === record.conversation_id && accessToken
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
          <ChatProcessRowIcon>
            <IconContextInjectionOutlineRegular size={14} />
          </ChatProcessRowIcon>
          <span className="shrink-0">{title}</span>
          <span className="chat-process-meta"><span className="chat-process-ellipsis" title={sourceTitle}>{label}</span></span>
        </button>
        {versionLink && <span className="ms-1.5 inline-flex shrink-0">{versionLink}</span>}
      </> : <>
        <IconContextInjectionOutlineRegular size={14} className="me-1.5 shrink-0" />
        <span className="shrink-0">{title}</span>
        <span className="chat-process-meta">{versionLink || <span className="chat-process-ellipsis" title={sourceTitle}>{label}</span>}</span>
      </>}
    </div>
    {inspectable && open && <InjectionBody key={JSON.stringify([record.id, location])}
      id={id} access={access} accessToken={accessToken} conversationId={record.conversation_id}
      {...location} sourceVersion={sourceVersion} />}
    {source.kind === "runtime_context_update" && !!record.data.model_request_id && !location && <p className="chat-context-source-body text-xs text-muted-foreground">
      {t("chat.contextRecords.bodyNotRecorded")}
    </p>}
  </li>
}

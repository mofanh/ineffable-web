import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { List, PanelRightOpen, ChevronDown, ChevronRight, FolderIcon, Terminal } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { PackagePanel } from "@/features/plugins/packages/host"
import { Contribution } from "@/app/dsh/frame-seats"
import { type FileTarget } from "@/app/dsh/resource-address"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { stopConversationTree } from "@/lib/api/api-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import { useApiResource } from "@/lib/app/use-api-resource"
import { DataState } from "@/components/app"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { formatConversationDuration } from "../model/conversation-duration"
import type { MachineWorkspaceObservation } from "../model/machine-workspace-observation"

type Row = {
  id: string
  title: string
  status: string
  run_id: string
  environment?: string
  workspace?: string | null
  operation?: string
  delegation_controls?: { can_append: boolean; can_resume_history: boolean; can_stop: boolean } | null
  package?: { id: string; version: string; digest: string } | null
  result?: string
  started_at: string
  updated_at: string
  exit_code?: number
  workspace_observation?: MachineWorkspaceObservation | null
  followup_conversation_id?: string | null
  child_conversation_id?: string | null
}
type Page = {
  items: Row[]
  total: number
  next: number | null
  environment: { id: string; name: string; status: string } | null
  operation?: CommandOperation
  running_activity?: { count: number; pending: boolean }
}
type Group = "children" | "commands" | "mailboxes"
type CommandOperation = "command" | "delegation_plugin"
type PanelPage = Pick<Page, "items" | "environment"> & {
  total: number | null
  hasMore: boolean
  externalTotal?: number | null
}
const taskStates = new Set([
  "queued", "pending_init", "running", "completed", "failed", "interrupted", "cancelled", "stopping",
  "awaiting_human", "suspended", "recoverable_disconnected", "outcome_unknown",
])
const activityGroups: readonly Group[] = ["children", "commands", "mailboxes"]
const firstPageSize = 5
export function loadActivity(
  token: string,
  conversation: string,
  group: Group | "active_commands",
  offset = 0,
  focus?: string,
  signal?: AbortSignal,
  limit = firstPageSize,
  operation?: CommandOperation,
) {
  const query = new URLSearchParams({ conversation_id: conversation, group, offset: String(offset), limit: String(limit) })
  if (focus) query.set("focus", focus)
  if (operation) query.set("operation", operation)
  return requestApiJson<Page>("/gateway/v1/conversations/activity?" + query, { accessToken: token, signal })
}

async function loadActivityPrefix(token: string, conversation: string, group: Group, length: number, signal: AbortSignal, operation?: CommandOperation) {
  const first = await loadActivity(token, conversation, group, 0, undefined, signal, Math.min(length, 100), operation)
  if (first.next === null || first.next >= length) return first
  const rows = new Map(first.items.map(row => [row.id, row]))
  let next: number | null = first.next
  let total = first.total
  while (next !== null && next < length) {
    const page = await loadActivity(token, conversation, group, next, undefined, signal, Math.min(length - next, 100), operation)
    for (const row of page.items) rows.set(row.id, row)
    total = page.total
    next = page.next !== null && page.next > next ? page.next : null
  }
  return { ...first, items: [...rows.values()], next, total }
}

function projectPage(page: Page, operation?: CommandOperation): PanelPage {
  const hasMore = page.next !== null
  if (!operation || page.operation === operation) return { ...page, hasMore }
  // Older Gateways return a mixed command page. Its total covers both operation types.
  const items = page.items.filter(row => row.operation === operation || (operation === "command" && !row.operation))
  return { items, environment: page.environment, total: hasMore ? null : items.length, hasMore }
}

async function loadPanelPage(token: string, conversation: string, group: Group, length: number, signal: AbortSignal): Promise<PanelPage> {
  if (group !== "children") {
    const operation = group === "commands" ? "command" : undefined
    return projectPage(await loadActivityPrefix(token, conversation, group, length, signal, operation), operation)
  }
  const [children, commandPage] = await Promise.all([
    loadActivityPrefix(token, conversation, "children", length, signal),
    loadActivityPrefix(token, conversation, "commands", length, signal, "delegation_plugin"),
  ])
  const external = projectPage(commandPage, "delegation_plugin")
  const rows = [...children.items, ...external.items]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
  return {
    items: rows.slice(0, length),
    environment: children.environment,
    total: external.total === null ? null : children.total + external.total,
    hasMore: rows.length > length || children.next !== null || external.hasMore,
    externalTotal: external.total,
  }
}

function loadFocusedActivity(token: string, conversation: string, group: Group, id: string, signal: AbortSignal) {
  return loadActivity(token, conversation, group === "mailboxes" ? group : "commands", 0, id, signal)
    .then(page => page.items.find(row => row.id === id))
}

type ChildDetail = {
  child: Row & { task?: string }
  can_control: boolean
  messages: { sequence: number; role: "input" | "assistant"; content: string; truncated: boolean }[]
  next_before: number | null
}

export function ChildDocument({ conversation, agent }: { conversation: string; agent: string }) {
  const { currentConversationId } = useConversationSession()
  const { currentSessionId } = useAuthSession()
  if (!currentSessionId || currentConversationId !== conversation) return null
  return <ChildExecution key={`${currentSessionId}/${conversation}/${agent}`} conversation={conversation} agent={agent} />
}

function ChildExecution({ conversation, agent }: { conversation: string; agent: string }) {
  const { accessToken, currentSessionId } = useAuthSession()
  const { getConversationSelectionIdentity, selectConversation, refreshConversations } = useConversationSession()
  const { t } = useTranslation()
  const [pages, setPages] = useState<number[]>([])
  const [input, setInput] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [feedback, setFeedback] = useState("")
  const before = pages.at(-1)
  const path = `/gateway/v1/conversations/${encodeURIComponent(conversation)}/children/${encodeURIComponent(agent)}`
  const data = useApiResource({
    enabled: !!accessToken,
    staleTime: 0,
    cacheKey: ["child", currentSessionId, conversation, agent, before],
    load: useCallback(
      () => requestApiJson<ChildDetail>(before ? `${path}?before=${before}` : path, { accessToken }),
      [accessToken, before, path],
    ),
  })
  const detail = data.data
  const row = detail?.child
  const canContinue = row && ["completed", "errored", "shutdown"].includes(row.status)
  useDocumentTitle(row?.title)
  useEffect(() => {
    if (before || !row || !["running", "pending_init", "interrupted"].includes(row.status)) return
    const id = setTimeout(data.reload, 2500)
    return () => clearTimeout(id)
  }, [before, row, data.reload])

  async function command(action: "send" | "stop" | "followup") {
    if (pending || !currentSessionId || (action === "followup" ? !canContinue : !detail?.can_control)) return
    const owner = getConversationSelectionIdentity()
    const stillSelected = () => getConversationSelectionIdentity().version === owner.version
      && getConversationSelectionIdentity().sessionId === owner.sessionId
    setPending(true)
    setError("")
    setFeedback("")
    try {
      const result = await requestApiJson<{ conversation_id?: string }>(action === "followup" ? `${path}/followup` : path, {
        accessToken, expectedSessionId: currentSessionId, method: "POST",
        body: action === "send" ? { action, content: input } : action === "stop" ? { action } : undefined,
      })
      if (stillSelected()) {
        if (action === "followup") {
          if (!isWorkspaceResourceId(result.conversation_id)) throw new Error(t("workbench.unavailableConversation"))
          selectConversation(result.conversation_id)
          void refreshConversations()
          return
        }
        if (action === "send") setInput("")
        setFeedback(t(action === "send" ? "sessionPanel.childInputAccepted" : "sessionPanel.childStopRequested"))
      }
    } catch (cause) {
      if (stillSelected()) setError(normalizeAppError(cause).message)
    } finally {
      if (stillSelected()) {
        setPending(false)
        void data.reload()
      }
    }
  }

  return (
    <DataState state={data.state} error={data.error} onRetry={data.reload}>
      {row && detail ? (
        <article className="space-y-3 p-3">
          <h3 className="font-medium">{row.title}</h3>
          <p className="text-sm text-muted-foreground" role="status">{row.status}</p>
          {(detail.next_before || before) && <div className="flex flex-wrap gap-1">
            {detail.next_before && <Button size="sm" variant="ghost" onClick={() => setPages([...pages, detail.next_before!])}>{t("sessionPanel.childOlder")}</Button>}
            {before && <Button size="sm" variant="ghost" onClick={() => setPages(pages.slice(0, -1))}>{t("sessionPanel.childNewer")}</Button>}
          </div>}
          <ol className="space-y-2">
            {detail.messages.map(message => <li key={message.sequence} className="rounded-lg border px-3 py-2">
              <div className="text-xs text-muted-foreground">{t(message.role === "input" ? "sessionPanel.childInput" : "sessionPanel.childReply")}</div>
              <p className="whitespace-pre-wrap break-words text-sm">{message.content}</p>
              {message.truncated && <p className="text-xs text-muted-foreground">{t("sessionPanel.childTruncated")}</p>}
            </li>)}
          </ol>
          {!before && detail.messages.length === 0 && row.task && <p className="whitespace-pre-wrap break-words text-sm">{row.task}</p>}
          {!before && row.result && (row.status !== "completed" || !detail.messages.some(message => message.role === "assistant"))
            && <p className="whitespace-pre-wrap break-words text-sm">{row.result}</p>}
          {!before && detail.can_control && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void command("send") }}>
            <textarea className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm" aria-label={t("sessionPanel.childInput")}
              placeholder={t("sessionPanel.childInputPlaceholder")} value={input} onChange={event => setInput(event.target.value)} readOnly={pending} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" type="submit" disabled={pending || !input.trim() || new TextEncoder().encode(input).length > 8192}>{t("sessionPanel.childSend")}</Button>
              <Button size="sm" type="button" variant="outline" disabled={pending} onClick={() => void command("stop")}>{t("sessionPanel.childStop")}</Button>
            </div>
          </form>}
          {!before && canContinue && <Button size="sm" type="button" variant="outline" disabled={pending}
            onClick={() => void command("followup")}>
            {t(row.followup_conversation_id ? "childFollowup.open" : "childFollowup.start")}
          </Button>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
        </article>
      ) : (
        <p role="status">{t("sessionPanel.unavailable")}</p>
      )}
    </DataState>
  )
}
function Contents({
  conversation,
  pageSize,
  machineChangesEnabled,
  openResource,
  close,
}: {
  conversation: string
  pageSize: number
  machineChangesEnabled: boolean
  openResource(target: FileTarget): void
  close(): void
}) {
  const { accessToken } = useAuthSession()
  const { currentSubagent, getConversationSelectionIdentity, selectConversation, refreshConversations } = useConversationSession()
  const { t } = useTranslation()
  const [pages, setPages] = useState<Partial<Record<Group, PanelPage>>>({})
  const [error, setError] = useState("")
  const [focus, setFocus] = useState<{ group: Group; row: Row } | null>(null)
  const [busy, setBusy] = useState(false)
  const lifetime = useRef<AbortController | null>(null)
  const visibleLimits = useRef<Record<Group, number>>({ children: pageSize, commands: pageSize, mailboxes: pageSize })
  const pageRevisions = useRef<Record<Group, number>>({ children: 0, commands: 0, mailboxes: 0 })
  const focusRevision = useRef(0)
  const refreshFocus = useEffectEvent(async (signal: AbortSignal) => {
    if (!focus || !accessToken) return
    const { group, row } = focus
    const revision = focusRevision.current
    const next = await loadFocusedActivity(accessToken, conversation, group, row.id, signal).catch(() => null)
    if (signal.aborted || revision !== focusRevision.current) return
    setFocus(current => current?.group === group && current.row.id === row.id
      ? next ? { group, row: next } : null
      : current)
  })
  useEffect(() => {
    const abort = new AbortController()
    lifetime.current = abort
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const revisions = { ...pageRevisions.current }
      try {
        const fresh = await Promise.all(activityGroups.map(async group => ({
          group,
          page: await loadPanelPage(accessToken!, conversation, group, visibleLimits.current[group], abort.signal),
        })))
        if (!abort.signal.aborted) {
          setPages(current => {
            const result = { ...current }
            for (const { group, page } of fresh) {
              if (revisions[group] === pageRevisions.current[group]) result[group] = page
            }
            return result
          })
          setError("")
          await refreshFocus(abort.signal)
        }
      } catch (e) {
        if (!abort.signal.aborted) {
          setPages({})
          setFocus(null)
          setError(normalizeAppError(e).message)
        }
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void refresh(), 4000)
    }
    setBusy(false)
    if (accessToken) void refresh()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [accessToken, conversation])
  function open(target: FileTarget) {
    openResource(target)
    close()
  }
  async function more(group: Group) {
    const page = pages[group],
      signal = lifetime.current?.signal
    if (!page?.hasMore || !accessToken || !signal || busy) return
    const requested = ++pageRevisions.current[group]
    const limit = visibleLimits.current[group] + pageSize
    setBusy(true)
    try {
      const next = await loadPanelPage(accessToken, conversation, group, limit, signal)
      if (!signal.aborted && requested === pageRevisions.current[group]) {
        visibleLimits.current[group] = limit
        pageRevisions.current[group]++
        setPages(previous => ({ ...previous, [group]: next }))
      }
    } catch (e) {
      if (!signal.aborted) setError(normalizeAppError(e).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  function collapse(group: Group, page: PanelPage) {
    visibleLimits.current[group] = pageSize
    pageRevisions.current[group]++
    const items = page.items.slice(0, pageSize)
    setPages(previous => ({ ...previous, [group]: {
      ...page, items, hasMore: page.hasMore || page.items.length > pageSize,
    } }))
    if (focus?.group === group && !items.some(row => row.id === focus.row.id)) {
      focusRevision.current++
      setFocus(null)
    }
  }
  const showDetails = async (group: Group, row: Row) => {
    const signal = lifetime.current?.signal
    if (!accessToken || !signal || signal.aborted || busy) return
    const revision = ++focusRevision.current
    if (focus?.group === group && focus.row.id === row.id) {
      setFocus(null)
      return
    }
    setBusy(true)
    try {
      const detail = await loadFocusedActivity(accessToken, conversation, group, row.id, signal)
      if (!signal.aborted && revision === focusRevision.current) setFocus(detail ? { group, row: detail } : null)
    } catch (cause) {
      if (!signal.aborted) setError(normalizeAppError(cause).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const env = pages.commands?.environment
  async function stopTree() {
    const signal = lifetime.current?.signal
    if (!accessToken || !signal || signal.aborted || busy) return
    setBusy(true)
    try {
      await stopConversationTree(accessToken, conversation, signal)
      if (signal.aborted) return
      notify.success({ title: t("sessionPanel.stopTreeRequested") })
      await refreshConversations()
    } catch (cause) {
      if (!signal.aborted) setError(normalizeAppError(cause).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  async function cancelDelegation(row: Row) {
    const signal = lifetime.current?.signal
    if (!accessToken || !signal || signal.aborted || busy) return
    focusRevision.current++
    setBusy(true)
    try {
      await requestApiJson("/gateway/v1/sandbox/execution-sessions/interrupt", {
        method: "POST", accessToken, workspaceId: row.workspace, signal,
        body: { execution_session_id: row.id },
      })
      if (signal.aborted) return
      const detail = await loadFocusedActivity(accessToken, conversation, "children", row.id, signal)
      if (!signal.aborted && detail) {
        focusRevision.current++
        setFocus({ group: "children", row: detail })
      }
    } catch (cause) {
      if (!signal.aborted) setError(normalizeAppError(cause).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  async function start() {
    if (!env || !accessToken || busy) return
    const identity = getConversationSelectionIdentity(),
      signal = lifetime.current?.signal
    setBusy(true)
    try {
      const receipt = await requestApiJson<{ execution_session_id: string; environment_id: string }>(
        "/gateway/v1/conversations/terminal",
        {
          method: "POST",
          accessToken,
          signal,
          body: { conversation_id: conversation, environment_id: env.id },
        },
      )
      const now = getConversationSelectionIdentity()
      if (
        !signal?.aborted &&
        now.version === identity.version &&
        now.sessionId === identity.sessionId &&
        receipt.environment_id === env.id
      )
        open({ kind: "terminal", environment: env.id, session: receipt.execution_session_id })
    } catch (e) {
      if (!signal?.aborted) setError(normalizeAppError(e).message)
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }
  return (
    <div className="session-activity-content" data-session-panel>
      {env && (
        <Contribution name="conversation.session.panel.section" id="environment">
          <section>
            <h3 className="text-xs text-muted-foreground">{t("sessionPanel.lastEnvironment")}</h3>
            <div className="flex items-center gap-2 py-1 text-sm">
              <FolderIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate" title={env.name}>{env.name}</span>
              <Button
                size="icon-sm"
                variant="ghost"
                className="ms-auto"
                aria-label={t("sessionPanel.terminal")}
                disabled={busy}
                onClick={() => void start()}
              >
                <Terminal />
              </Button>
            </div>
          </section>
        </Contribution>
      )}
      <PackagePanel close={close} />
      {activityGroups.map((group) => {
        const page = pages[group]
        const canStopTree = group === "children" && Boolean(currentSubagent || page?.items.some(row => row.child_conversation_id))
        if (!page || (!page.items.length && !page.hasMore && !canStopTree)) return null
        const remaining = page.total === null ? null : page.total - page.items.length
        const count = page.externalTotal ? t("sessionPanel.externalTasks", { count: page.externalTotal }) : page.total
        return (
          <Contribution name="conversation.session.panel.section" key={group} id={group}>
            <section className="border-t pt-2">
              <h3 className="mb-1 flex justify-between text-xs text-muted-foreground">
                {t(`sessionPanel.${group}`)}
                {count !== null && <span>{count}</span>}
              </h3>
              {page.items.map((row) => {
                const detail = focus?.group === group && focus.row.id === row.id ? focus.row : null
                const isDelegation = row.operation === "delegation_plugin"
                const isInternalChild = group === "children" && !isDelegation
                const status = detail?.status ?? row.status
                const taskState = group === "children" && taskStates.has(status)
                  ? t(`sessionPanel.taskState.${status}`) : null
                const running = ["queued", "running", "pending_init"].includes(status)
                const elapsed = formatConversationDuration(
                  (running ? Date.now() : Date.parse(row.updated_at)) - Date.parse(row.started_at),
                )
                return <div key={row.id}>
                <div className="flex items-center gap-1 text-sm">
                  <button
                    type="button"
                    aria-expanded={isInternalChild ? undefined : Boolean(detail)}
                    className="session-activity-row"
                    data-child-conversation={row.child_conversation_id || undefined}
                    title={row.title}
                    onClick={() => {
                      if (row.child_conversation_id) {
                        selectConversation(row.child_conversation_id)
                        close()
                      } else if (isInternalChild) {
                        window.dispatchEvent(
                          new CustomEvent("ineffable:inspect-child", {
                            detail: { conversation, agent: row.id },
                          }),
                        )
                        close()
                      } else void showDetails(group, row)
                    }}
                  >
                    <span
                      aria-label={taskState ?? status}
                      className="session-activity-status"
                      data-status={status}
                      title={taskState ?? status}
                    />
                    <span className="min-w-0 flex-1 truncate">{row.title}</span>
                    {taskState && !["running", "completed"].includes(status)
                      ? <small>{taskState}</small>
                      : !isDelegation && elapsed && <small>{elapsed}</small>}
                    {row.child_conversation_id && <ChevronRight size={14} aria-hidden="true" />}
                  </button>
                  {row.child_conversation_id && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      title={t("sessionPanel.inspectChild")}
                      aria-label={t("sessionPanel.inspectChild")}
                      onClick={() => open({ kind: "conversation", conversation: row.child_conversation_id! })}
                    >
                      <PanelRightOpen />
                    </Button>
                  )}
                  {group !== "mailboxes" && !isDelegation && !row.child_conversation_id && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("sessionPanel.inspect")}
                      onClick={() =>
                        isInternalChild
                          ? open({ kind: "child", conversation, agent: row.id })
                          : row.environment &&
                            open({ kind: "terminal", environment: row.environment, session: row.id })
                      }
                    >
                      <ChevronRight />
                    </Button>
                  )}
                </div>
                {detail && <div className="session-activity-detail">
                  {group !== "mailboxes" ? <>
                    <span>{taskState ?? detail.status}</span>
                    {isDelegation && detail.delegation_controls?.can_append === false &&
                      !detail.delegation_controls.can_resume_history && <span>{t("sessionPanel.singleTask")}</span>}
                    {detail.package && <span title={detail.package.digest}>{detail.package.id} v{detail.package.version}</span>}
                    {detail.exit_code != null && <span>{t("sessionPanel.exit", { code: detail.exit_code })}</span>}
                    {detail.result && <pre>{detail.result}</pre>}
                    {machineChangesEnabled && !!detail.workspace_observation?.changes.length && <Button size="sm" variant="link" className="px-0"
                      onClick={() => open({ kind: "machine-changes", conversation, execution: row.id })}>
                      {t("machineChanges.title")}
                    </Button>}
                    {isDelegation && running && detail.delegation_controls?.can_stop !== false && <Button size="sm" variant="outline" disabled={busy}
                      onClick={() => void cancelDelegation(detail)}>{t("sessionPanel.stopDelegation")}</Button>}
                    {!isDelegation && detail.environment && <Button size="sm" variant="link" className="px-0"
                      onClick={() => open({ kind: "terminal", environment: detail.environment!, session: detail.id })}>
                      {t("sessionPanel.follow")}
                    </Button>}
                  </> : <p>{detail.result || t("sessionPanel.noReport")}</p>}
                </div>}
                </div>
              })}
              {page.hasMore && (
                <Button size="sm" variant="ghost" className="session-activity-fold" disabled={busy} onClick={() => void more(group)}>
                  <ChevronDown aria-hidden="true" />
                  {remaining !== null && remaining > 0 ? t("sessionPanel.more", { count: remaining }) : t("sessionPanel.moreUnknown")}
                </Button>
              )}
              {visibleLimits.current[group] > pageSize && <Button size="sm" variant="ghost" className="session-activity-fold" disabled={busy}
                onClick={() => collapse(group, page)}><ChevronDown className="rotate-180" aria-hidden="true" />{t("sessionPanel.collapse")}</Button>}
              {canStopTree && <Button size="sm" variant="ghost" className="text-destructive" disabled={busy}
                onClick={() => void stopTree()}>{t("sessionPanel.stopTree")}</Button>}
            </section>
          </Contribution>
        )
      })}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!error &&
        !env &&
        pages.commands &&
        activityGroups.every(group => !pages[group]?.items.length && !pages[group]?.hasMore) &&
        <p className="text-sm text-muted-foreground">{t("sessionPanel.empty")}</p>}
    </div>
  )
}
export function SessionPanel({ openResource, active, executing, dockTarget, pageSize = firstPageSize, machineChangesEnabled }: {
  openResource(target: FileTarget): void
  active: boolean
  executing?: boolean
  dockTarget: HTMLElement | null
  pageSize?: number
  machineChangesEnabled: boolean
}) {
  const { currentConversationId } = useConversationSession()
  const { currentSessionId, accessToken } = useAuthSession()
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  const [docked, setDocked] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const panelId = useId()
  const open = requested && active && !!currentConversationId && !!currentSessionId
  const scope = `${currentSessionId}/${currentConversationId}`
  const [summary, setSummary] = useState<{ scope: string; count: number }>()
  const priorCount = summary?.scope === scope ? summary.count : 0
  if (requested && !active) setRequested(false)
  if (summary && (!active || summary.scope !== scope)) setSummary(undefined)
  const close = () => setRequested(false)
  function changeOpen(opened: boolean) {
    if (opened) setSummary(undefined)
    setRequested(opened)
  }

  useEffect(() => {
    if (!active || open || !currentConversationId || !accessToken) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      let activity = { count: 0, pending: false }
      try {
        const page = await loadActivity(accessToken!, currentConversationId!, "active_commands", 0, undefined, controller.signal, 1)
        if (page.running_activity) activity = page.running_activity
      } catch { /* The full panel displays request errors. */ }
      if (controller.signal.aborted) return
      const { count, pending } = activity
      setSummary({ scope, count })
      if (count > 0 || pending || executing) timer = setTimeout(() => void refresh(), 4000)
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [accessToken, active, currentConversationId, executing, open, scope])

  useLayoutEffect(() => {
    if (!dockTarget) return
    let preference = dockTarget.style.getPropertyValue("--chat-preferred-width")
    const measure = () => {
      const width = dockTarget.clientWidth
      const reading = parseFloat(getComputedStyle(dockTarget).getPropertyValue("--chat-reading-width"))
      const scroll = dockTarget.querySelector<HTMLElement>("[data-chat-scroll-region]")
      const gutter = scroll ? scroll.offsetWidth - scroll.clientWidth : 0
      if (dockTarget.style.getPropertyValue("--chat-scrollbar-width") !== `${gutter}px`) {
        dockTarget.style.setProperty("--chat-scrollbar-width", `${gutter}px`)
      }
      setDocked(width - gutter - reading >= 380)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(dockTarget)
    const preferences = new MutationObserver(() => {
      const width = dockTarget.style.getPropertyValue("--chat-preferred-width")
      if (width === preference) return
      preference = width
      measure()
    })
    preferences.observe(dockTarget, { attributeFilter: ["style"] })
    return () => {
      observer.disconnect()
      preferences.disconnect()
    }
  }, [dockTarget])

  useEffect(() => {
    if (!open || !docked) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !panel.current?.contains(document.activeElement)) return
      event.preventDefault()
      setRequested(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener("keydown", dismiss)
    return () => document.removeEventListener("keydown", dismiss)
  }, [open, docked])

  const showRunning = active && !open && priorCount > 0
  const button = <Button ref={trigger} type="button" variant="ghost" size="icon-sm"
    disabled={!active || !currentConversationId}
    aria-label={t("sessionPanel.title")} title={t("sessionPanel.title")}
    aria-expanded={docked ? open : undefined} aria-controls={docked && open ? panelId : undefined}
    onClick={docked ? () => changeOpen(!requested) : undefined} className="conversation-header-action session-panel-trigger"
    aria-description={showRunning ? t("sessionPanel.running", { count: priorCount }) : undefined}
  >
    <List aria-hidden="true" />
    {showRunning && <span className="session-panel-running-indicator" aria-hidden="true" />}
  </Button>
  const contents = currentConversationId && currentSessionId && <Contents key={`${scope}/${pageSize}`} conversation={currentConversationId}
    pageSize={pageSize} machineChangesEnabled={machineChangesEnabled} openResource={openResource} close={close} />
  if (docked && dockTarget) return <>
    {button}
    {open && createPortal(<aside ref={panel} id={panelId} aria-label={t("sessionPanel.title")}
      className="session-activity-dock" data-session-panel-docked>{contents}</aside>, dockTarget)}
  </>
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} collisionPadding={8} aria-label={t("sessionPanel.title")}
        className="w-[min(280px,calc(100dvw-16px))] rounded-xl p-0">
        {contents}
      </PopoverContent>
    </Popover>
  )
}

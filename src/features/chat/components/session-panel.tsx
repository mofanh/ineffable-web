import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { List, ChevronDown, ChevronRight, FolderIcon, Terminal } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Contribution } from "@/app/dsh/frame-seats"
import { type FileTarget } from "@/app/dsh/resource-address"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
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
  package?: { id: string; version: string; digest: string } | null
  result?: string
  started_at: string
  updated_at: string
  exit_code?: number
  has_workspace_observation?: boolean
  workspace_observation?: MachineWorkspaceObservation | null
  followup_conversation_id?: string | null
}
type Page = {
  items: Row[]
  total: number
  next: number | null
  environment: { id: string; name: string; status: string } | null
}
type Group = "children" | "commands" | "mailboxes"
const activityGroups: readonly Group[] = ["children", "commands", "mailboxes"]
const firstPageSize = 5
export function loadActivity(
  token: string,
  conversation: string,
  group: Group | "active_commands" | "run_changes",
  offset = 0,
  focus?: string,
  signal?: AbortSignal,
  limit = firstPageSize,
) {
  const query = new URLSearchParams({ conversation_id: conversation, group, offset: String(offset), limit: String(limit) })
  if (focus) query.set("focus", focus)
  return requestApiJson<Page>("/gateway/v1/conversations/activity?" + query, { accessToken: token, signal })
}

async function loadActivityPrefix(token: string, conversation: string, group: Group, length: number, signal: AbortSignal) {
  const first = await loadActivity(token, conversation, group, 0, undefined, signal, Math.min(length, 100))
  if (first.next === null || first.next >= length) return first
  const rows = new Map(first.items.map(row => [row.id, row]))
  let next: number | null = first.next
  let total = first.total
  while (next !== null && next < length) {
    const page = await loadActivity(token, conversation, group, next, undefined, signal, Math.min(length - next, 100))
    for (const row of page.items) rows.set(row.id, row)
    total = page.total
    next = page.next !== null && page.next > next ? page.next : null
  }
  return { ...first, items: [...rows.values()], next, total }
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
  openResource,
  close,
}: {
  conversation: string
  openResource(target: FileTarget): void
  close(): void
}) {
  const { accessToken } = useAuthSession()
  const { getConversationSelectionIdentity } = useConversationSession()
  const { t } = useTranslation()
  const [pages, setPages] = useState<Partial<Record<Group, Page>>>({})
  const [error, setError] = useState("")
  const [focus, setFocus] = useState<{ group: "mailboxes" | "commands"; row: Row } | null>(null)
  const [busy, setBusy] = useState(false)
  const lifetime = useRef<AbortController | null>(null)
  const visibleLimits = useRef<Record<Group, number>>({ children: firstPageSize, commands: firstPageSize, mailboxes: firstPageSize })
  const pageRevisions = useRef<Record<Group, number>>({ children: 0, commands: 0, mailboxes: 0 })
  const focusRevision = useRef(0)
  const refreshFocus = useEffectEvent(async (signal: AbortSignal) => {
    if (!focus || !accessToken) return
    const { group, row } = focus
    const revision = focusRevision.current
    const response = await loadActivity(accessToken, conversation, group, 0, row.id, signal).catch(() => null)
    if (signal.aborted || revision !== focusRevision.current) return
    const next = response?.items[0]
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
          page: await loadActivityPrefix(accessToken!, conversation, group, visibleLimits.current[group], abort.signal),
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
    if (!page || page.next === null || !signal || busy) return
    const requested = ++pageRevisions.current[group]
    const limit = visibleLimits.current[group] + firstPageSize
    setBusy(true)
    try {
      const next = await loadActivityPrefix(accessToken!, conversation, group, limit, signal)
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
  function collapse(group: Group, page: Page) {
    visibleLimits.current[group] = firstPageSize
    pageRevisions.current[group]++
    setPages(previous => ({ ...previous, [group]: {
      ...page, items: page.items.slice(0, firstPageSize), next: page.total > firstPageSize ? firstPageSize : null,
    } }))
    if (focus?.group === group && !page.items.slice(0, firstPageSize).some(row => row.id === focus.row.id)) setFocus(null)
  }
  const showDetails = async (group: "mailboxes" | "commands", row: Row) => {
    const signal = lifetime.current?.signal
    if (!signal || signal.aborted || busy) return
    if (focus?.group === group && focus.row.id === row.id) {
      setFocus(null)
      return
    }
    setBusy(true)
    try {
      const response = await loadActivity(accessToken!, conversation, group, 0, row.id, signal)
      if (!signal.aborted) setFocus(response.items[0] ? { group, row: response.items[0] } : null)
    } catch (cause) {
      if (!signal.aborted) setError(normalizeAppError(cause).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const env = pages.commands?.environment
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
      const response = await loadActivity(accessToken, conversation, "commands", 0, row.id, signal)
      if (!signal.aborted && response.items[0]) {
        focusRevision.current++
        setFocus({ group: "commands", row: response.items[0] })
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
      {activityGroups.map((group) => {
        const page = pages[group]
        return page?.items.length ? (
          <Contribution name="conversation.session.panel.section" key={group} id={group}>
            <section className="border-t pt-2">
              <h3 className="mb-1 flex justify-between text-xs text-muted-foreground">
                {t(`sessionPanel.${group}`)}
                <span>{page.total}</span>
              </h3>
              {page.items.map((row) => {
                const detail = focus?.group === group && focus.row.id === row.id ? focus.row : null
                const isDelegation = row.operation === "delegation_plugin"
                const running = ["queued", "running", "pending_init"].includes(detail?.status ?? row.status)
                const elapsed = formatConversationDuration(
                  (running ? Date.now() : Date.parse(row.updated_at)) - Date.parse(row.started_at),
                )
                return <div key={row.id}>
                <div className="flex items-center gap-1 text-sm">
                  <button
                    type="button"
                    aria-expanded={group === "children" ? undefined : Boolean(detail)}
                    className="session-activity-row"
                    title={row.title}
                    onClick={() => {
                      if (group === "children") {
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
                      aria-label={row.status}
                      className="session-activity-status"
                      data-status={row.status}
                      title={row.status}
                    />
                    <span className="min-w-0 flex-1 truncate">{row.title}</span>
                    {elapsed && <small>{elapsed}</small>}
                  </button>
                  {group !== "mailboxes" && !isDelegation && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("sessionPanel.inspect")}
                      onClick={() =>
                        group === "children"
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
                  {group === "commands" ? <>
                    <span>{detail.status}</span>
                    {detail.package && <span title={detail.package.digest}>{detail.package.id} v{detail.package.version}</span>}
                    {detail.exit_code != null && <span>{t("sessionPanel.exit", { code: detail.exit_code })}</span>}
                    {detail.result && <pre>{detail.result}</pre>}
                    {row.has_workspace_observation && <Button size="sm" variant="link" className="px-0"
                      onClick={() => open({ kind: "machine-changes", conversation, execution: row.id })}>
                      {t("machineChanges.title")}
                    </Button>}
                    {isDelegation && running && <Button size="sm" variant="outline" disabled={busy}
                      onClick={() => void cancelDelegation(detail)}>{t("sessionPanel.stopDelegation")}</Button>}
                    {!isDelegation && detail.environment && <Button size="sm" variant="link" className="px-0"
                      onClick={() => open({ kind: "terminal", environment: detail.environment!, session: detail.id })}>
                      {t("sessionPanel.follow")}
                    </Button>}
                  </> : <p>{detail.result || t("sessionPanel.noReport")}</p>}
                </div>}
                </div>
              })}
              {page.next !== null && (
                <Button size="sm" variant="ghost" className="session-activity-fold" disabled={busy} onClick={() => void more(group)}>
                  <ChevronDown aria-hidden="true" />
                  {t("sessionPanel.more", { count: Math.max(0, page.total - page.items.length) })}
                </Button>
              )}
              {page.items.length > firstPageSize && <Button size="sm" variant="ghost" className="session-activity-fold" disabled={busy}
                onClick={() => collapse(group, page)}><ChevronDown className="rotate-180" aria-hidden="true" />{t("sessionPanel.collapse")}</Button>}
            </section>
          </Contribution>
        ) : null
      })}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!error &&
        !env &&
        pages.commands &&
        !pages.commands.total &&
        !pages.children?.total &&
        !pages.mailboxes?.total && <p className="text-sm text-muted-foreground">{t("sessionPanel.empty")}</p>}
    </div>
  )
}
export function SessionPanel({ openResource, active, executing, dockTarget }: {
  openResource(target: FileTarget): void
  active: boolean
  executing?: boolean
  dockTarget: HTMLElement | null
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
  const watched = useRef<string | null>(null)
  const priorCount = summary?.scope === scope ? summary.count : 0
  if (requested && !active) setRequested(false)
  const close = () => setRequested(false)

  useEffect(() => {
    if (open || executing) watched.current = scope
    if (!active || open || !currentConversationId || !accessToken || (!executing && watched.current !== scope)) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      let count = 0
      try {
        const page = await loadActivity(accessToken!, currentConversationId!, "active_commands", 0, undefined, controller.signal, 1)
        count = page.total
      } catch { /* The full panel displays request errors. */ }
      if (controller.signal.aborted) return
      setSummary({ scope, count })
      if (count > 0 || executing) {
        watched.current = scope
        timer = setTimeout(() => void refresh(), 4000)
      } else watched.current = null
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

  const button = <Button ref={trigger} type="button" variant="ghost" size="icon-sm"
    disabled={!active || !currentConversationId}
    aria-label={t("sessionPanel.title")} title={t("sessionPanel.title")}
    aria-expanded={docked ? open : undefined} aria-controls={docked && open ? panelId : undefined}
    onClick={docked ? () => setRequested(value => !value) : undefined} className="conversation-header-action"
    aria-description={!open && priorCount ? t("machineChanges.active", { count: priorCount }) : undefined}
  ><List aria-hidden="true" />{!open && priorCount > 0 && <sup className="text-[10px] font-medium tabular-nums" aria-hidden="true">{priorCount}</sup>}</Button>
  const contents = currentConversationId && currentSessionId && <Contents key={`${currentSessionId}:${currentConversationId}`} conversation={currentConversationId}
    openResource={openResource} close={close} />
  if (docked && dockTarget) return <>
    {button}
    {open && createPortal(<aside ref={panel} id={panelId} aria-label={t("sessionPanel.title")}
      className="session-activity-dock" data-session-panel-docked>{contents}</aside>, dockTarget)}
  </>
  return (
    <Popover open={open} onOpenChange={setRequested}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} collisionPadding={8} aria-label={t("sessionPanel.title")}
        className="w-[min(280px,calc(100dvw-16px))] rounded-xl p-0">
        {contents}
      </PopoverContent>
    </Popover>
  )
}

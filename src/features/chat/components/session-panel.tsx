import { useCallback, useEffect, useRef, useState } from "react"
import { List, ChevronRight, Terminal } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Contribution } from "@/app/dsh/frame-seats"
import { type FileTarget } from "@/app/dsh/resource-address"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useApiResource } from "@/lib/app/use-api-resource"
import { DataState } from "@/components/app"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"

type Row = {
  id: string
  title: string
  status: string
  run_id: string
  environment?: string
  result?: string
  started_at: string
  updated_at: string
  exit_code?: number
}
type Page = {
  items: Row[]
  total: number
  next: number | null
  environment: { id: string; name: string; status: string } | null
}
type Group = "children" | "commands" | "mailboxes"
export function loadActivity(
  token: string,
  conversation: string,
  group: Group,
  offset = 0,
  focus?: string,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ conversation_id: conversation, group, offset: String(offset) })
  if (focus) query.set("focus", focus)
  return requestApiJson<Page>("/gateway/v1/conversations/activity?" + query, { accessToken: token, signal })
}
export function ChildDocument({ conversation, agent }: { conversation: string; agent: string }) {
  const { accessToken } = useAuthSession()
  const { currentConversationId } = useConversationSession()
  const { t } = useTranslation()
  const data = useApiResource({
    enabled: !!accessToken && currentConversationId === conversation,
    cacheKey: ["child", conversation, agent, accessToken],
    load: useCallback(
      () => loadActivity(accessToken!, conversation, "children", 0, agent),
      [accessToken, conversation, agent],
    ),
  })
  const row = data.data?.items[0]
  useDocumentTitle(row?.title)
  useEffect(() => {
    if (!row || !["running", "pending_init"].includes(row.status)) return
    const id = setTimeout(data.reload, 2500)
    return () => clearTimeout(id)
  }, [row, data.reload])
  if (currentConversationId !== conversation) return null
  return (
    <DataState state={data.state} error={data.error} onRetry={data.reload}>
      {row ? (
        <article className="space-y-3 p-3">
          <h3 className="font-medium">{row.title}</h3>
          <p className="text-sm">{row.status}</p>
          <p className="whitespace-pre-wrap">{row.result}</p>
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
  const [expanded, setExpanded] = useState<Group | null>(null)
  const [focus, setFocus] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const lifetime = useRef<AbortController | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    lifetime.current = abort
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const [children, commands, mailboxes] = await Promise.all([
          loadActivity(accessToken!, conversation, "children", 0, undefined, abort.signal),
          loadActivity(accessToken!, conversation, "commands", 0, undefined, abort.signal),
          loadActivity(accessToken!, conversation, "mailboxes", 0, undefined, abort.signal),
        ])
        if (!abort.signal.aborted) {
          setPages({ children, commands, mailboxes })
          setError("")
        }
      } catch (e) {
        if (!abort.signal.aborted) {
          setPages({})
          setError(normalizeAppError(e).message)
        }
      }
      if (!abort.signal.aborted && !expanded) timer = setTimeout(() => void refresh(), 4000)
    }
    if (!expanded) void refresh()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [accessToken, conversation, expanded])
  function open(target: FileTarget) {
    openResource(target)
    close()
  }
  async function more(group: Group) {
    const page = pages[group],
      signal = lifetime.current?.signal
    if (!page || page.next === null || !signal || busy) return
    setBusy(true)
    try {
      const next = await loadActivity(accessToken!, conversation, group, page.next, undefined, signal)
      if (!signal.aborted) {
        const seen = new Set(page.items.map((row) => row.id))
        setExpanded(group)
        setPages((prev) => ({
          ...prev,
          [group]: { ...next, items: [...page.items, ...next.items.filter((row) => !seen.has(row.id))] },
        }))
      }
    } catch (e) {
      if (!signal.aborted) setError(normalizeAppError(e).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const showMailbox = async (id: string) => {
    const signal = lifetime.current?.signal
    if (!signal || signal.aborted) return
    if (focus?.id === id) {
      setFocus(null)
      return
    }
    setBusy(true)
    try {
      const response = await loadActivity(accessToken!, conversation, "mailboxes", 0, id, signal)
      if (!signal.aborted) setFocus(response.items[0] ?? null)
    } catch (cause) {
      if (!signal.aborted) setError(normalizeAppError(cause).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const env = pages.commands?.environment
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
    <div className="max-h-[72dvh] space-y-3 overflow-y-auto" data-session-panel>
      {env && (
        <Contribution name="conversation.session.panel.section" id="environment">
          <section>
            <h3 className="text-xs text-muted-foreground">{t("sessionPanel.lastEnvironment")}</h3>
            <div className="flex items-center justify-between gap-2 py-1 text-sm">
              <span className="min-w-0 truncate" title={env.name}>{env.name}</span>
              <Button
                size="icon-sm"
                variant="ghost"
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
      {(["children", "commands", "mailboxes"] as const).map((group) => {
        const page = pages[group]
        return page?.items.length ? (
          <Contribution name="conversation.session.panel.section" key={group} id={group}>
            <section className="border-t pt-2">
              <h3 className="mb-1 flex justify-between text-xs text-muted-foreground">
                {t(`sessionPanel.${group}`)}
                <span>{page.total}</span>
              </h3>
              {page.items.map((row) => (
                <div key={row.id} className="flex items-center gap-1 text-sm">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 rounded py-1.5 text-left hover:bg-muted"
                    onClick={() => {
                      if (group === "children") {
                        window.dispatchEvent(
                          new CustomEvent("ineffable:inspect-child", {
                            detail: { conversation, agent: row.id },
                          }),
                        )
                        close()
                      } else if (group === "mailboxes") void showMailbox(row.id)
                      else setFocus(focus?.id === row.id ? null : row)
                    }}
                  >
                    <span
                      aria-label={row.status}
                      className="size-2 shrink-0 rounded-full bg-current"
                      title={row.status}
                    />
                    <span className="min-w-0 flex-1 truncate">{row.title}</span>
                    <small>
                      {Math.max(
                        0,
                        Math.round(
                          ((["running", "pending_init"].includes(row.status)
                            ? Date.now()
                            : Date.parse(row.updated_at)) -
                            Date.parse(row.started_at)) /
                            1000,
                        ),
                      )}
                      s
                    </small>
                  </button>
                  {group !== "mailboxes" && (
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
              ))}
              {focus && group === "mailboxes" && page.items.some((row) => row.id === focus.id) && (
                <p className="whitespace-pre-wrap break-words rounded bg-muted p-2 text-sm">
                  {focus.result || t("sessionPanel.noReport")}
                </p>
              )}
              {focus && group === "commands" && page.items.some((row) => row.id === focus.id) && (
                <div className="rounded bg-muted p-2 text-xs">
                  {focus.status}{" "}
                  {focus.exit_code != null && t("sessionPanel.exit", { code: focus.exit_code })}{" "}
                  <Button
                    size="sm"
                    variant="link"
                    onClick={() =>
                      focus.environment &&
                      open({ kind: "terminal", environment: focus.environment, session: focus.id })
                    }
                  >
                    {t("sessionPanel.follow")}
                  </Button>
                </div>
              )}
              {page.next !== null && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void more(group)}>
                  {t("sessionPanel.more", { count: Math.max(0, page.total - page.items.length) })}
                </Button>
              )}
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
export function SessionPanel({ openResource }: { openResource(target: FileTarget): void }) {
  const { currentConversationId } = useConversationSession()
  const [owner, setOwner] = useState<string | null>(null)
  const { t } = useTranslation()
  useEffect(() => {
    const close = () => setOwner(null)
    window.addEventListener("ineffable:trajectory-open", close)
    return () => window.removeEventListener("ineffable:trajectory-open", close)
  }, [])
  return (
    <Popover
      open={!!currentConversationId && owner === currentConversationId}
      onOpenChange={(v) => setOwner(v ? currentConversationId : null)}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!currentConversationId}
          aria-label={t("sessionPanel.title")}
          className="conversation-header-action"
        >
          <List />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(20rem,calc(100dvw-1rem))]">
        {currentConversationId && (
          <Contents
            key={currentConversationId}
            conversation={currentConversationId}
            openResource={openResource}
            close={() => setOwner(null)}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

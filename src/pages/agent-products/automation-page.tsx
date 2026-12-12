import * as React from "react"
import { useNavigate } from "react-router-dom"
import { draftPath } from "@/routes/conversation-path"
import { MessageSquarePlus, Plus, RotateCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppListToolbar, AppPage, AppSearchBar, DataState, EmptyState, ErrorState, Notice } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { AutomationEditor } from "@/features/automations/automation-editor"
import { applyRule, automationEntry, reconcileAutomationList, removeRule } from "@/features/automations/automation-resources"
import { deleteAutomation, listAutomations, runAutomation, updateAutomation, type Automation, type AutomationRun } from "@/lib/api/api-client"
import { ApiRequestError, normalizeAppError } from "@/lib/app/api-errors"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { confirm } from "@/lib/app/confirm"
import { useActionScope } from "@/lib/app/use-action-scope"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useApiResource } from "@/lib/app/use-api-resource"
import { AutomationTaskRow, type AutomationAction } from "./automation-task-row"

const EMPTY_AUTOMATION_RUNS: Record<string, AutomationRun[]> = {}

const statusFilters = ["active", "inactive", "all"] as const
type StatusFilter = (typeof statusFilters)[number]

function groupRunsByAutomation(runs: AutomationRun[]) {
  const grouped: Record<string, AutomationRun[]> = {}
  for (const run of runs) {
    (grouped[run.automation_id] ??= []).push(run)
  }
  return grouped
}

function useAccessToken() {
  const { accessToken } = useAuthSession()
  if (!accessToken) throw new Error("auth required")
  return accessToken
}

export function AutomationPage() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const accessToken = useAccessToken()
  const { currentSessionId } = useAuthSession()
  const { conversations, refreshConversations, selectConversation } =
    useConversationSession()
  const createTrigger = React.useRef<HTMLButtonElement>(null)
  const [editor, setEditor] = React.useState<{
    session: typeof currentSessionId
    automation: Automation | null
    trigger: HTMLElement | null
  } | null>(null)
  const [query, setQuery] = React.useState("")
  const [filter, setFilter] = React.useState<StatusFilter>("all")
  const [openTask, setOpenTask] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [lastRunConversationId, setLastRunConversationId] = React.useState<
    string | null
  >(null)

  const reportActionError = React.useCallback(
    (caught: unknown, fallbackMessage: string, title: string) => {
      const appError = normalizeAppError(caught, { fallbackMessage })
      setError(appError.message)
      notify.error({
        title,
        description: appError.message,
      })
      return appError.message
    },
    [],
  )

  const loadAutomationData = React.useCallback(async () => {
    const [automationsResponse] = await Promise.all([
      listAutomations(accessToken),
      refreshConversations(),
    ])
    return {
      automations: reconcileAutomationList(currentSessionId, automationsResponse.automations),
      runs: groupRunsByAutomation(automationsResponse.runs),
    }
  }, [accessToken, currentSessionId, refreshConversations])

  const automationResource = useApiResource({
    cacheKey: ["automations", currentSessionId],
    load: loadAutomationData,
    errorMessage: t("automation.feedback.loadFailed"),
  })
  const automations = automationResource.data?.automations ?? []
  const automationRuns = automationResource.data?.runs ?? EMPTY_AUTOMATION_RUNS
  const reload = automationResource.reload

  const conversationsById = React.useMemo(
    () =>
      new Map(
        conversations.map((conversation) => [conversation.id, conversation]),
      ),
    [conversations],
  )
  const search = query.trim().toLowerCase()
  const filteredAutomations = automations.filter((automation) => {
    if (filter !== "all" && automation.status !== filter) return false
    return !search || `${automation.name} ${automation.description ?? ""} ${automation.message}`.toLowerCase().includes(search)
  })

  function startCreateAutomation() {
    setError(null)
    setEditor({ session: currentSessionId, automation: null, trigger: createTrigger.current })
  }

  function startEditAutomation(automation: Automation, trigger: HTMLElement | null) {
    if (pendingActions.current.has(automation.id) || actionStates[automation.id]) return
    setError(null)
    setEditor({ session: currentSessionId, automation, trigger })
  }

  const captureActionScope = useActionScope(`${currentSessionId}:automations`)
  const pendingActions = React.useRef(new Set<string>())
  const uncertainActions = React.useRef(new Map<string, "active" | "inactive" | "archive" | "run">())
  const [actionStates, setActionStates] = React.useState<Record<string, "pending" | "uncertain">>({})
  React.useEffect(() => { pendingActions.current.clear(); uncertainActions.current.clear(); setActionStates({}) }, [currentSessionId])

  async function verifyActions(acknowledgeId?: string, returnFocusTo?: HTMLElement) {
    const isCurrent = captureActionScope()
    if (openTask) invalidateApiResourceCache(["automation-runs", currentSessionId, openTask])
    const response = await reload()
    if (!response || !isCurrent()) return
    const resolved = new Set<string>()
    for (const [id, expected] of uncertainActions.current) {
      const actual = response.automations.find(item => item.id === id)
      if ((expected === "archive" && !actual) || actual?.status === expected) resolved.add(id)
    }
    if (acknowledgeId && !resolved.has(acknowledgeId)) {
      const accepted = await confirm({ title: t("interaction.verifyResult"), description: t("interaction.verifyResultHint"), confirmLabel: t("common.confirm"), returnFocusTo })
      if (!isCurrent() || !accepted) return
      resolved.add(acknowledgeId)
    }
    for (const id of resolved) uncertainActions.current.delete(id)
    setActionStates(current => {
      const next = { ...current }
      for (const id of resolved) delete next[id]
      return next
    })
  }

  async function runAction(automation: Automation, action: AutomationAction, returnFocusTo?: HTMLElement) {
    if (pendingActions.current.has(automation.id) || actionStates[automation.id] === "uncertain") return
    const isCurrent = captureActionScope()
    const ownsSession = captureAuthSession(accessToken)
    pendingActions.current.add(automation.id)
    let submitted = false
    try {
      if (action === "archive") {
        const confirmed = await confirm({
          title: t("automation.feedback.archiveTitle", { name: automation.name }),
          description: t("automation.feedback.archiveDescription"),
          confirmLabel: t("automation.feedback.archive"),
          variant: "destructive",
          returnFocusTo,
          returnFocusAfterConfirmTo: createTrigger.current ?? undefined,
        })
        if (!confirmed) return
      }
      if (!isCurrent()) return
      setError(null)
      setActionStates(current => ({ ...current, [automation.id]: "pending" }))
      submitted = true
      if (action === "archive") {
        await deleteAutomation(accessToken, automation.id)
        if (ownsSession()) removeRule(currentSessionId, automation.id, new ApiRequestError(t("error.notFound"), { status: 404 }))
      } else if (action === "toggle") {
        const baseline = automationEntry(currentSessionId, automation.id).revision
        const { automation: saved } = await updateAutomation(accessToken, automation.id, {
          expected_revision: automation.revision,
          status: automation.status === "active" ? "inactive" : "active",
        })
        if (ownsSession()) applyRule(currentSessionId, saved, baseline)
      } else {
        const response = await runAutomation(accessToken, automation.id)
        if (!ownsSession()) return
        invalidateApiResourceCache(["automations", currentSessionId])
        invalidateApiResourceCache(["automation", currentSessionId, automation.id])
        invalidateApiResourceCache(["automation-runs", currentSessionId, automation.id])
        if (isCurrent()) setLastRunConversationId(response.conversation_id)
      }
      if (!isCurrent()) return
      if (action === "archive") setEditor(current => current?.automation?.id === automation.id ? null : current)
      notify.success({ title: t(action === "run" ? "interaction.receivedTask" : action === "archive" ? "automation.feedback.archived" : automation.status === "active" ? "automation.feedback.paused" : "automation.feedback.enabled"), description: automation.name })
      // The write has settled; refreshing is a separate observable read.
      void reload()
    } catch (caught) {
      if (!isCurrent()) return
      const failure = normalizeAppError(caught)
      reportActionError(caught, t("automation.feedback.statusFailed"), t("automation.feedback.statusFailedTitle"))
      if (action === "toggle" && failure.status === 409) void reload()
      if (submitted && (!failure.status || failure.status >= 500)) {
        uncertainActions.current.set(automation.id, action === "toggle" ? automation.status === "active" ? "inactive" : "active" : action)
        setActionStates(current => ({ ...current, [automation.id]: "uncertain" }))
      }
    } finally {
      if (isCurrent()) {
        pendingActions.current.delete(automation.id)
        setActionStates(current => {
          if (current[automation.id] !== "pending") return current
          const next = { ...current }; delete next[automation.id]; return next
        })
      }
    }
  }

  function openConversation(conversationId: string | null | undefined) {
    if (!conversationId) {
      return
    }
    selectConversation(conversationId)
    window.dispatchEvent(new Event("ineffable:right-sidebar:open"))
  }

  const emptyTitle = search
    ? t("automation.page.noMatches")
    : filter === "active"
      ? t("automation.page.noEnabled")
      : filter === "inactive"
        ? t("automation.page.noPaused")
        : t("automation.page.emptyTitle")

  return (
    <AppPage
      title={t("automation.page.title")}
      actions={
        <>
          <Button
            variant="ghost"
            size="toolbar"
            className="max-md:w-11 max-md:p-0"
            disabled={automationResource.isRefreshing}
            onClick={() => void verifyActions()}
            aria-label={t("automation.page.refreshLabel")}
          >
            <RotateCw className={automationResource.isRefreshing ? "motion-safe:animate-spin" : ""} />
            <span className="max-md:sr-only">{t("automation.page.refresh")}</span>
          </Button>
          <Button ref={createTrigger} className="max-md:h-11" aria-label={t("automation.form.createTitle")} onClick={startCreateAutomation}>
            <Plus />
            <span className="md:hidden">{t("automation.page.create")}</span>
            <span className="max-md:hidden">{t("automation.form.createTitle")}</span>
          </Button>
        </>
      }
    >
      <ErrorState error={error} title={t("common.operationFailed")} />
      {automationResource.data && <ErrorState error={automationResource.error} onRetry={() => void verifyActions()} />}

      {lastRunConversationId ? (
        <Notice tone="success" title={t("interaction.receivedTask")}>
          {t("interaction.receivedTaskHint")} {" "}
          <Button variant="link" className="h-auto p-0" onClick={() => openConversation(lastRunConversationId)}>
            {t("automation.page.openConversation")}
          </Button>
        </Notice>
      ) : null}

      <section aria-label={t("automation.page.listTitle")} className="min-w-0 space-y-3">
        <div data-slot="automation-toolbar">
          <AppListToolbar
            className="border-0 bg-transparent p-0"
            search={
              <AppSearchBar value={query} onChange={setQuery} placeholder={t("automation.page.searchPlaceholder")} />
            }
            actions={<Button variant="outline" size="sm" disabled={!currentSessionId}
              onClick={() => void navigate(draftPath, { state: { showCompactChat: true, automationDraftSession: currentSessionId } })}>
              <MessageSquarePlus aria-hidden="true" />
              {t("automation.fromConversation")}
            </Button>}
            filters={
              <div role="group" aria-label={t("automation.page.statusFilter")} className="flex flex-wrap gap-1">
                {statusFilters.map((status) => (
                  <Button
                    key={status}
                    size="sm"
                    className="max-md:h-10"
                    variant={filter === status ? "secondary" : "ghost"}
                    aria-pressed={filter === status}
                    onClick={() => setFilter(status)}
                  >
                    {status === "all" ? t("automation.page.all") : t(`automation.status.${status}`)}
                  </Button>
                ))}
              </div>
            }
          />
        </div>
        <DataState
          state={automationResource.state}
          error={automationResource.error}
          loadingLabel={t("automation.page.loading")}
          onRetry={reload}
        >
          {filteredAutomations.length ? (
            <ul data-slot="automation-list" className="min-w-0 divide-y rounded-xl border">
              {filteredAutomations.map((automation) => (
                <li key={automation.id}>
                  <AutomationTaskRow
                    automation={automation}
                    latestRun={automationRuns[automation.id]?.[0]}
                    conversationTitle={conversationsById.get(automation.conversation_id)?.title}
                    open={openTask === automation.id}
                    onOpenChange={(open) => setOpenTask(open ? automation.id : null)}
                    actionState={actionStates[automation.id]}
                    verifying={automationResource.isRefreshing}
                    edit={(trigger) => startEditAutomation(automation, trigger)}
                    runAction={(action, trigger) => void runAction(automation, action, trigger)}
                    verify={(trigger) => void verifyActions(automation.id, trigger)}
                    openConversation={openConversation}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              className="flex min-h-56 flex-col items-center justify-center border-0 bg-transparent text-center"
              title={emptyTitle}
              description={!search && !automations.length ? t("automation.page.emptyDescription") : undefined}
            />
          )}
        </DataState>
      </section>

      {editor && editor.session === currentSessionId && (
        <AutomationEditor
          key={editor.automation?.id ?? "new"}
          automation={editor.automation}
          close={() => setEditor(null)}
          onCloseAutoFocus={(event) => {
            const trigger = editor.trigger
            const target = trigger?.isConnected && trigger.checkVisibility() && !trigger.matches(":disabled")
              ? trigger
              : createTrigger.current
            if (!target?.isConnected || !target.checkVisibility()) return
            event.preventDefault()
            target.focus({ preventScroll: true })
          }}
        />
      )}
    </AppPage>
  )
}

import * as React from "react"
import { Clock3, Edit3, History, Play, Plus, RotateCw, Trash2, Zap } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppMetricPage, AppSearchBar, AppSectionCard, DataState, EmptyState, ErrorState, Notice, StatusBadge } from "@/components/app"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { AutomationEditor } from "@/features/automations/automation-editor"
import { applyRule, automationEntry, reconcileAutomationList, removeRule } from "@/features/automations/automation-resources"
import { automationTriggerLabel } from "@/features/automations/automation-trigger-label"
import { deleteAutomation, listAutomations, runAutomation, updateAutomation, type Automation, type AutomationRun } from "@/lib/api/api-client"
import { ApiRequestError, normalizeAppError } from "@/lib/app/api-errors"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { confirm } from "@/lib/app/confirm"
import { useActionScope } from "@/lib/app/use-action-scope"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useApiResource } from "@/lib/app/use-api-resource"
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n"

const EMPTY_AUTOMATION_RUNS: Record<string, AutomationRun[]> = {}

function triggerKindLabel(triggerKind: string) {
  if (triggerKind === "manual") return i18n.t("automation.trigger.manual")
  if (triggerKind === "once") return i18n.t("automation.trigger.once")
  if (triggerKind === "interval") return i18n.t("automation.trigger.interval")
  if (triggerKind === "calendar") return i18n.t("automation.trigger.calendar")
  return triggerKind
}

function statusLabel(status: string) {
  if (["created", "dispatching", "streaming", "awaiting_human", "suspended", "cancelled", "validating", "skipped"].includes(status)) return i18n.t(`automation.status.${status}`)
  if (status === "active") return i18n.t("automation.status.active")
  if (status === "inactive") return i18n.t("automation.status.inactive")
  if (status === "completed") return i18n.t("automation.status.completed")
  if (status === "failed") return i18n.t("automation.status.failed")
  if (status === "running") return i18n.t("automation.status.running")
  if (status === "queued") return i18n.t("automation.status.queued")
  return status
}

function formatRunTime(value?: string | null) {
  if (!value) return "—"
  return new Intl.DateTimeFormat(
    normalizeLanguage(i18n.resolvedLanguage || i18n.language),
    {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    },
  ).format(new Date(value))
}

function runStatusCounts(runsByAutomation: Record<string, AutomationRun[]>) {
  return Object.values(runsByAutomation).reduce(
    (counts, runs) => {
      runs.forEach((run) => {
        counts.total += 1
        if (run.status === "failed") counts.failed += 1
      })
      return counts
    },
    { total: 0, failed: 0 },
  )
}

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
  const { t } = useTranslation()
  const accessToken = useAccessToken()
  const { currentSessionId } = useAuthSession()
  const { conversations, refreshConversations, selectConversation } =
    useConversationSession()
  const [editor, setEditor] = React.useState<{ session: typeof currentSessionId; automation: Automation | null } | null>(null)
  const [query, setQuery] = React.useState("")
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
  const runCounts = React.useMemo(
    () => runStatusCounts(automationRuns),
    [automationRuns],
  )

  const filteredAutomations = automations.filter((automation) =>
    `${automation.name} ${automation.description ?? ""} ${automation.message}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  )

  function startEditAutomation(automation: Automation) {
    if (pendingActions.current.has(automation.id) || actionStates[automation.id]) return
    setError(null)
    setEditor({ session: currentSessionId, automation })
  }

  const captureActionScope = useActionScope(`${currentSessionId}:automations`)
  const pendingActions = React.useRef(new Set<string>())
  const uncertainActions = React.useRef(new Map<string, "active" | "inactive" | "archive" | "run">())
  const [actionStates, setActionStates] = React.useState<Record<string, "pending" | "uncertain">>({})
  React.useEffect(() => { pendingActions.current.clear(); uncertainActions.current.clear(); setActionStates({}) }, [currentSessionId])

  async function verifyActions(acknowledgeId?: string) {
    const isCurrent = captureActionScope()
    const response = await reload()
    if (!response || !isCurrent()) return
    const resolved = new Set<string>()
    for (const [id, expected] of uncertainActions.current) {
      const actual = response.automations.find(item => item.id === id)
      if ((expected === "archive" && !actual) || actual?.status === expected) resolved.add(id)
    }
    if (acknowledgeId && !resolved.has(acknowledgeId)) {
      const accepted = await confirm({ title: t("interaction.verifyResult"), description: t("interaction.verifyResultHint"), confirmLabel: t("common.confirm") })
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

  async function runAction(automation: Automation, action: "archive" | "toggle" | "run") {
    if (pendingActions.current.has(automation.id) || actionStates[automation.id] === "uncertain") return
    const isCurrent = captureActionScope()
    const ownsSession = captureAuthSession(accessToken)
    pendingActions.current.add(automation.id)
    let submitted = false
    try {
      if (action === "archive" && !await confirm({ title: t("automation.feedback.archiveTitle", { name: automation.name }), description: t("automation.feedback.archiveDescription"), confirmLabel: t("automation.feedback.archive"), variant: "destructive" })) return
      if (!isCurrent()) return
      setActionStates(current => ({ ...current, [automation.id]: "pending" }))
      submitted = true
      if (action === "archive") {
        await deleteAutomation(accessToken, automation.id)
        if (ownsSession()) removeRule(currentSessionId, automation.id, new ApiRequestError(t("error.notFound"), { status: 404 }))
      } else if (action === "toggle") {
        const baseline = automationEntry(currentSessionId, automation.id).revision
        const { automation: saved } = await updateAutomation(accessToken, automation.id, { status: automation.status === "active" ? "inactive" : "active" })
        if (ownsSession()) applyRule(currentSessionId, saved, baseline)
      } else {
        const response = await runAutomation(accessToken, automation.id)
        if (!ownsSession()) return
        invalidateApiResourceCache(["automations", currentSessionId])
        invalidateApiResourceCache(["automation", currentSessionId, automation.id])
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

  return (
    <AppMetricPage
      title={t("automation.page.title")}
      subtitle={t("automation.page.subtitle")}
      metrics={[
        {
          label: t("automation.page.enabled"),
          value: automationResource.data
            ? String(
                automations.filter(
                  (automation) => automation.status === "active",
                ).length,
              )
            : "—",
          icon: Zap,
          tone: "amber",
        },
        {
          label: t("automation.page.scheduled"),
          value: automationResource.data
            ? String(
                automations.filter((automation) => automation.next_run_at)
                  .length,
              )
            : "—",
          detail: t("automation.page.scheduledDetail"),
          icon: Clock3,
          tone: "blue",
        },
        {
          label: t("automation.page.recentRuns"),
          value: automationResource.data ? String(runCounts.total) : "—",
          detail: runCounts.failed
            ? t("automation.page.failedRuns", { count: runCounts.failed })
            : t("automation.page.recentRunsDetail"),
          icon: History,
          tone: "green",
        },
      ]}
      actions={
        <>
          <Button
            variant="outline"
            disabled={automationResource.isRefreshing}
            onClick={() => void verifyActions()}
            aria-label={t("automation.page.refreshLabel")}
          >
            <RotateCw className={automationResource.isRefreshing ? "animate-spin" : ""} />
            <span className="hidden sm:inline">{t("automation.page.refresh")}</span>
          </Button>
          <Button onClick={() => { setError(null); setEditor({ session: currentSessionId, automation: null }) }}>
            <Plus className="size-4" />{t("automation.form.createTitle")}
          </Button>
        </>
      }
    >
      <ErrorState error={error} title={t("common.operationFailed")} />

      {lastRunConversationId ? (
        <Notice tone="success" title={t("interaction.receivedTask")}>
          {t("interaction.receivedTaskHint")} {" "}
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => openConversation(lastRunConversationId)}
          >
            {t("automation.page.openConversation")}
          </Button>
        </Notice>
      ) : null}

      <AppSectionCard
        title={t("automation.page.listTitle")}
        description={t("automation.page.listDescription")}
        icon={Zap}
        actions={
          <div className="hidden min-w-72 @min-[40rem]/metric-page:block">
            <AppSearchBar
              value={query}
              onChange={setQuery}
              placeholder={t("automation.page.searchPlaceholder")}
            />
          </div>
        }
      >
        <div className="space-y-3 @min-[40rem]/metric-page:hidden">
          <AppSearchBar
            value={query}
            onChange={setQuery}
            placeholder={t("automation.page.searchPlaceholder")}
          />
        </div>
        <DataState
          state={automationResource.state}
          error={automationResource.error}
          empty={automations.length === 0}
          emptyTitle={t("automation.page.emptyTitle")}
          emptyDescription={t("automation.page.emptyDescription")}
          loadingLabel={t("automation.page.loading")}
          onRetry={() => void reload()}
        >
          <div data-slot="automation-list" className="mt-3 grid min-w-0 gap-3">
            {filteredAutomations.map((automation) => (
            <div
              key={automation.id}
              data-slot="automation-item"
              className="min-w-0 rounded-xl border border-border bg-background/70 p-4 transition-colors hover:border-foreground/20"
            >
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-[1_1_10rem]">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 wrap-anywhere text-base font-medium">{automation.name}</p>
                    <StatusBadge
                      status={automation.status}
                      label={statusLabel(automation.status)}
                    />
                  </div>
                  <button
                    type="button"
                    className="mt-1 max-w-full truncate text-left text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    onClick={() => openConversation(automation.conversation_id)}
                  >
                    {t("automation.page.sourceConversation")} · {" "}
                    {conversationsById.get(automation.conversation_id)?.title ??
                      automation.conversation_id}
                  </button>
                </div>
                <Badge variant="outline" className="shrink-0">
                  {triggerKindLabel(automation.trigger_kind)}
                </Badge>
              </div>
              {automation.pause_reason === "workspace_archived" && <Notice>{t("workspaceLifecycle.taskPaused")}</Notice>}
              {actionStates[automation.id] === "uncertain" && <Notice tone="warning">{t("interaction.pendingResult")} <Button variant="link" disabled={automationResource.isRefreshing} onClick={() => void verifyActions(automation.id)}>{t("interaction.verifyResult")}</Button></Notice>}
              {automation.runtime_config ? <button type="button" className="mt-2 max-w-full wrap-anywhere text-left text-xs text-muted-foreground hover:text-foreground" onClick={() => startEditAutomation(automation)}>
                {t("automation.runtime.title")} · {automation.runtime_config.model_profile_id} · {t(`chat.composer.capabilityMode.${automation.runtime_config.capability_exposure.mode}`)}
              </button> : null}
              <p className="mt-4 line-clamp-3 wrap-anywhere rounded-lg bg-muted/40 px-3 py-2.5 text-sm leading-6 text-muted-foreground">
                {automation.message}
              </p>

              <dl className="mt-4 grid min-w-0 gap-3 text-xs @min-[40rem]/metric-page:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">
                    {t("automation.page.triggerRule")}
                  </dt>
                  <dd className="mt-1 font-medium">{automationTriggerLabel(automation)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("automation.page.nextRun")}
                  </dt>
                  <dd className="mt-1 font-medium">
                    {formatRunTime(automation.next_run_at)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("automation.page.latestRun")}
                  </dt>
                  <dd className="mt-1 font-medium">
                    {formatRunTime(automation.last_run_at)}
                  </dd>
                </div>
              </dl>

              {(automationRuns[automation.id] ?? []).slice(0, 3).length > 0 ? (
                <div className="mt-4 space-y-2 border-t pt-3 text-xs">
                  <p className="font-medium">
                    {t("automation.page.recentRunRecords")}
                  </p>
                  {(automationRuns[automation.id] ?? [])
                    .slice(0, 3)
                    .map((run) => (
                      <div
                        key={run.id}
                        data-slot="automation-run"
                        className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-muted-foreground"
                      >
                        <div className="min-w-0 flex-[1_1_10rem] space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={run.status} label={statusLabel(run.status)} />
                            <span className="text-xs">{formatRunTime(run.scheduled_for ?? run.created_at)}</span>
                          </div>
                          {run.error ? <p className="wrap-anywhere text-destructive">{run.error}</p> : null}
                        </div>
                        {run.conversation_id ? (
                          <button type="button" className="max-w-full shrink-0 wrap-anywhere text-left hover:text-foreground hover:underline" onClick={() => openConversation(run.conversation_id)}>
                            {t("automation.page.viewConversation")}
                          </button>
                        ) : !run.error ? <span className="min-w-0 wrap-anywhere">{t("automation.page.noConversation")}</span> : null}
                      </div>
                    ))}
                </div>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2 border-t pt-3">
                <Button
                  size="sm"
                  disabled={Boolean(actionStates[automation.id]) || automation.status !== "active"}
                  onClick={() => void runAction(automation, "run")}
                >
                  <Play className="size-3.5" />
                  {t("automation.page.runNow")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => startEditAutomation(automation)}
                  disabled={Boolean(actionStates[automation.id])}
                >
                  <Edit3 className="size-3.5" />
                  {t("automation.page.edit")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={Boolean(actionStates[automation.id])}
                  onClick={() => void runAction(automation, "toggle")}
                >
                  {automation.status === "active"
                    ? t("automation.page.pause")
                    : t("automation.page.enable")}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={Boolean(actionStates[automation.id])}
                  onClick={() => void runAction(automation, "archive")}
                >
                  <Trash2 className="size-3.5" />
                  {t("automation.feedback.archive")}
                </Button>
              </div>
            </div>
            ))}
            {filteredAutomations.length === 0 ? (
              <EmptyState
                title={t("automation.page.noMatches")}
                description={t("automation.page.noMatchesDescription")}
              />
            ) : null}
          </div>
        </DataState>
      </AppSectionCard>

      {editor && editor.session === currentSessionId && <AutomationEditor key={editor.automation?.id ?? "new"}
        automation={editor.automation} close={() => setEditor(null)} />}
    </AppMetricPage>
  )
}

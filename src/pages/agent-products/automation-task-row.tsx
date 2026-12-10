import { useCallback, useId, useRef, useState } from "react"
import { ChevronDown, Clock3, Edit3, Ellipsis, Pause, Play, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { DataState, ErrorState, Notice, StatusBadge } from "@/components/app"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { automationTriggerLabel } from "@/features/automations/automation-trigger-label"
import { useAuthSession } from "@/features/auth/app-session"
import { modelChoiceLabel } from "@/features/models/api/model-services"
import { listAutomationRuns, listModelProfiles, listSandboxWorkspaceEnvironments, type Automation, type AutomationRun, type AutomationRuntimeConfig } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

const runStatuses = [
  "created", "dispatching", "streaming", "awaiting_human", "suspended",
  "cancelled", "validating", "skipped", "completed", "failed", "running", "queued",
] as const

export type AutomationAction = "archive" | "toggle" | "run"

function runStatusLabel(status: string) {
  const known = runStatuses.find((value) => value === status)
  return known ? i18n.t(`automation.status.${known}`) : status
}

function RunTime({ value }: { value?: string | null }) {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return <>—</>
  const formatted = new Intl.DateTimeFormat(
    normalizeLanguage(i18n.resolvedLanguage || i18n.language),
    { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" },
  ).format(date)
  return <time dateTime={value ?? undefined}>{formatted}</time>
}

function RunHistory({ automationId, openConversation }: {
  automationId: string
  openConversation: (conversationId: string | null | undefined) => void
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const history = useApiResource({
    enabled: Boolean(accessToken),
    cacheKey: ["automation-runs", currentSessionId, automationId],
    staleTime: 0,
    load: useCallback(() => listAutomationRuns(accessToken!, automationId), [accessToken, automationId]),
  })
  const runs = history.data?.runs
  return (
    <div className="space-y-2">
      {history.data && <ErrorState error={history.error} onRetry={history.reload} />}
      <DataState state={history.state} error={history.error} onRetry={history.reload} empty={runs?.length === 0} emptyTitle={t("automation.page.noRunRecords")}>
        <ul className="min-w-0 divide-y">
          {runs?.map((run) => (
            <li key={run.id} data-slot="automation-run" className="flex min-w-0 flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
              <div className="min-w-0 flex-[1_1_10rem] space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <StatusBadge status={run.status} label={runStatusLabel(run.status)} />
                  <RunTime value={run.scheduled_for ?? run.created_at} />
                </div>
                {run.error ? <p className="wrap-anywhere text-destructive">{run.error}</p> : null}
              </div>
              {run.conversation_id ? (
                <Button variant="ghost" size="sm" className="max-w-full"
                  onClick={() => openConversation(run.conversation_id)}>
                  {t("automation.page.viewConversation")}
                </Button>
              ) : !run.error && <span className="min-w-0 wrap-anywhere text-muted-foreground">{t("automation.page.noConversation")}</span>}
            </li>
          ))}
        </ul>
      </DataState>
    </div>
  )
}

function RuntimeSummary({ config }: { config: AutomationRuntimeConfig }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const environmentId = config.sandbox?.environment_id
  const workspaceId = config.workspace_id
  // Use the same catalogs as the conversation composer and automation editor.
  const { data: models } = useApiResource({
    enabled: Boolean(accessToken && config.model_profile_id),
    cacheKey: ["chat-model-profiles", currentSessionId, accessToken],
    load: useCallback(() => listModelProfiles(accessToken ?? ""), [accessToken]),
  })
  const { data: environments } = useApiResource({
    enabled: Boolean(accessToken && environmentId),
    cacheKey: ["automation-environments", accessToken, workspaceId],
    load: useCallback(() => listSandboxWorkspaceEnvironments(accessToken, workspaceId), [accessToken, workspaceId]),
  })
  const model = models?.profiles.find(profile => profile.id === config.model_profile_id)
  const environment = environments?.environments.find(item => item.environment_id === environmentId)
  const provider = environments?.providers.find(item => item.provider_id === environment?.provider_id)
  return <>
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{t("chat.composer.model")}</dt>
      <dd className="leading-6 wrap-anywhere">{model ? modelChoiceLabel(model) : config.model_profile_id || "—"}</dd>
    </div>
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{t("chat.composer.sandbox")}</dt>
      <dd className="leading-6 wrap-anywhere">{provider?.display_name || environmentId || t("automation.runtime.none")}</dd>
    </div>
  </>
}

export function AutomationTaskRow({
  automation, latestRun, conversationTitle, open, onOpenChange, actionState, verifying, edit,
  runAction, verify, openConversation,
}: {
  automation: Automation
  latestRun?: AutomationRun
  conversationTitle?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  actionState?: "pending" | "uncertain"
  verifying: boolean
  edit: (trigger: HTMLElement | null) => void
  runAction: (action: AutomationAction, trigger?: HTMLElement) => void
  verify: (trigger?: HTMLElement) => void
  openConversation: (conversationId: string | null | undefined) => void
}) {
  const { t } = useTranslation()
  const metadataId = useId()
  const rowTrigger = useRef<HTMLButtonElement>(null)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const [view, setView] = useState<"rule" | "runs">("rule")
  const active = automation.status === "active"
  return (
    <Collapsible
      data-slot="automation-item"
      open={open}
      onOpenChange={(expanded) => { if (expanded) setView("rule"); onOpenChange(expanded) }}
      className="@container/automation-row min-w-0"
    >
      <div className={cn("flex min-w-0 items-start gap-1 rounded-lg p-1 transition-colors", open && "bg-muted/45")}>
        <CollapsibleTrigger
          ref={rowTrigger}
          type="button"
          aria-label={automation.name}
          aria-describedby={metadataId}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md p-2.5 text-left outline-none transition-colors hover:bg-muted/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary @min-[22rem]/automation-row:flex">
            <Clock3 className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 space-y-1">
            <span className={cn("block text-sm font-semibold", open ? "wrap-anywhere" : "truncate")} title={automation.name}>{automation.name}</span>
            <span id={metadataId} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
              <StatusBadge
                status={automation.status}
                label={active ? t("automation.status.active") : automation.status === "inactive" ? t("automation.status.inactive") : automation.status}
                tone={automation.status === "inactive" ? "neutral" : undefined}
              />
              <span className="min-w-0 wrap-anywhere">{automationTriggerLabel(automation)}</span>
              {active && automation.next_run_at ? <span>{t("automation.page.nextRun")} <RunTime value={automation.next_run_at} /></span> : null}
              {latestRun ? (
                <span className={latestRun.status === "failed" ? "text-destructive" : undefined}>
                  {latestRun.status === "failed" ? t("automation.page.latestRunFailed") : t("automation.page.latestRunStatus", { status: runStatusLabel(latestRun.status) })}
                </span>
              ) : null}
            </span>
          </span>
          <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", open && "rotate-180")} aria-hidden="true" />
        </CollapsibleTrigger>
        <div className="flex shrink-0 items-center gap-0.5 pt-1">
          {active && <Button size="sm" variant="outline" className="px-2 max-md:hidden @min-[32rem]/automation-row:px-2.5"
            disabled={Boolean(actionState)} onClick={() => runAction("run")}>
            <Play className="size-3.5" aria-hidden="true" />
            <span className="sr-only @min-[32rem]/automation-row:not-sr-only">{t("automation.page.runNow")}</span>
          </Button>}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button ref={menuTrigger} type="button" variant="ghost" size="icon-sm" className="max-md:size-11" aria-label={t("automation.page.taskActions")} disabled={Boolean(actionState)}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-md:[&_[data-slot=dropdown-menu-item]]:min-h-11">
              <DropdownMenuItem onSelect={() => edit(menuTrigger.current)}><Edit3 />{t("automation.page.edit")}</DropdownMenuItem>
              {active && <DropdownMenuItem className="md:hidden" onSelect={() => runAction("run")}>
                <Play />{t("automation.page.runNow")}
              </DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => runAction("toggle")}>
                {active ? <Pause /> : <Play />}
                {active ? t("automation.page.pause") : t("automation.page.enable")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => runAction("archive", rowTrigger.current ?? undefined)}>
                <Trash2 />{t("automation.feedback.archive")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {automation.pause_reason === "workspace_archived" && <Notice className="mx-3 my-2">{t("workspaceLifecycle.taskPaused")}</Notice>}
      {actionState === "uncertain" && (
        <Notice className="mx-3 my-2" tone="warning">
          {t("interaction.pendingResult")}{" "}
          <Button variant="link" size="sm" disabled={verifying} onClick={() => verify(rowTrigger.current ?? undefined)}>{t("interaction.verifyResult")}</Button>
        </Notice>
      )}
      <CollapsibleContent className="space-y-4 px-3 pt-2 pb-4 @min-[32rem]/automation-row:px-4">
        <div role="group" aria-label={t("automation.page.detailView")} className="flex flex-wrap gap-1 border-b pb-2">
          <Button variant={view === "rule" ? "secondary" : "ghost"} size="sm" aria-pressed={view === "rule"} onClick={() => setView("rule")}>
            {t("automation.page.rule")}
          </Button>
          <Button variant={view === "runs" ? "secondary" : "ghost"} size="sm" aria-pressed={view === "runs"} onClick={() => setView("runs")}>
            {t("automation.page.runRecords")}
          </Button>
        </div>
        {view === "runs" ? <RunHistory automationId={automation.id} openConversation={openConversation} /> : (
          <div className="space-y-4">
            {automation.description ? <p className="wrap-anywhere text-sm text-muted-foreground">{automation.description}</p> : null}
            <p className="rounded-md bg-muted/45 px-3 py-2.5 text-sm leading-6 whitespace-pre-wrap wrap-anywhere">{automation.message}</p>
            <dl className="grid min-w-0 gap-3 text-sm @min-[26rem]/automation-row:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t("automation.page.sourceConversation")}</dt>
                <dd>
                  {automation.fresh_conversation ? <span className="leading-6">{t("automationTarget.fresh")}</span> : <button type="button" className="max-w-full truncate rounded-sm text-left leading-6 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    title={conversationTitle} onClick={() => openConversation(automation.conversation_id)}>
                    {conversationTitle || t("automation.page.openConversation")}
                  </button>}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("automation.page.latestRun")}</dt>
                <dd className="leading-6"><RunTime value={automation.last_run_at} /></dd>
              </div>
              {automation.runtime_config && <RuntimeSummary config={automation.runtime_config} />}
            </dl>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { Boxes, ChevronDown, Globe2, Plus, RotateCw, Search, Target, Terminal, Workflow } from "lucide-react"
import { draftPath } from "@/routes/conversation-path"
import { botPath, botPlatforms, isBotPackage, imPackage } from "@/features/channels/adapters"
import { PluginDetailPage, usePluginNavigation } from "@/features/plugins/plugin-detail-page"
import { usePluginChatSelection } from "@/features/plugins/plugin-details"
import { Contribution } from "@/app/dsh/frame-seats"
import { AppPage, DataState, ErrorState, FormField, FormSection, StatusBadge } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button, buttonVariants } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuthSession, useWorkspaceSession } from "@/features/auth/app-session"
import { useDelegationPlugins } from "@/features/plugins/delegation-plugin-manager"
import { readDelegationPlugins } from "@/features/plugins/delegation-plugin-api"
import { SandboxDirectoryShares } from "@/features/plugins/sandbox-directory-shares"
import { SandboxPermissionSetting } from "@/features/plugins/sandbox-permission-setting"
import { DeploymentSettings } from "@/features/plugins/deployment-settings"
import { LongTaskSettings, type LongTaskPolicy } from "@/features/plugins/long-task-settings"
import { WebPluginSettings } from "@/features/plugins/web-plugin-settings"
import { getConversationPreferences, listConversationCapabilityCatalog, listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"
import { usePageActive } from "@/lib/app/page-activity"
import { sandboxEnvironmentChoices } from "@/lib/app/sandbox-environments"
import { groupCapabilityCatalog } from "@/features/chat/model/capability-catalog-selection"
import { useWorkbenchPlugins } from "@/features/plugins/workbench-plugin-manager"
import { PluginCatalogRow, type PluginEntry } from "@/features/plugins/plugin-catalog-row"
import { usePackageToolRevision, useWorkbenchPluginCatalog } from "@/features/plugins/workbench-plugin-api"
import { usePackageManager } from "@/features/plugins/packages/manager"
import { officialPath } from "@/features/plugins/packages/api"
import { PackagePage } from "@/features/plugins/packages/package-page"
import { cn } from "@/lib/utils"

type Policy = {
  subagent_depth: number
  subagent_concurrency: number
  subagent_wait_ms: number
  tool_parallel: number
  max_turns: number
  sandbox_enabled: boolean
  command_timeout_seconds: number
  terminal_yield_ms: number
  terminal_output_bytes: number
}
type Preference = { revision: number; max_concurrency: number | null }
type Builtins = { deployment: Policy; subagent: Preference; long_task?: LongTaskPolicy | null }

const plugins = [
  { id: "subagents", title: "builtin.subagents", summary: "builtin.subagentsSummary", icon: Boxes, tone: "text-indigo-600 dark:text-indigo-400" },
  { id: "web", title: "builtin.web", summary: "builtin.webSummary", icon: Globe2, tone: "text-teal-700 dark:text-teal-400" },
  { id: "long-task", title: "builtin.longTask", summary: "builtin.longTaskSummary", icon: Target,
    tone: "text-rose-600 dark:text-rose-400", keywords: ["/goal", "/plan", "todo", "目标", "计划", "里程碑", "长任务"] },
  { id: "loop", title: "builtin.loop", summary: "builtin.loopSummary", icon: Workflow, tone: "text-violet-600 dark:text-violet-400" },
  { id: "sandbox", title: "builtin.sandbox", summary: "builtin.sandboxSummary", icon: Terminal, tone: "text-sky-700 dark:text-sky-400" },
] as const

type BuiltinId = (typeof plugins)[number]["id"]

function LimitEditor({ token, session, data, onSaved, reload }: {
  token: string
  session: string | null
  data: Builtins
  onSaved: (preference: Preference) => void
  reload: () => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(data.subagent.max_concurrency?.toString() ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const pending = useRef(false)
  const captureScope = useActionScope(session ?? "")
  const max = data.deployment.subagent_concurrency
  const limit = value === "" ? null : Number(value)
  const valid = limit === null || (Number.isInteger(limit) && limit >= 1 && limit <= max)
  const changed = limit !== data.subagent.max_concurrency

  async function save() {
    if (pending.current || !changed || !valid || error?.status === 409) return
    const isCurrent = captureScope()
    const ownsSession = captureAuthSession(token)
    pending.current = true
    setSaving(true)
    setError(null)
    try {
      const saved = await requestApiJson<Preference>("/gateway/v1/plugins/builtins/subagents", {
        method: "PUT",
        accessToken: token,
        body: { expected_revision: data.subagent.revision, max_concurrency: limit },
      })
      if (!ownsSession()) return
      if (isCurrent()) {
        onSaved(saved)
        notify.success({ title: t("builtin.saved") })
      } else {
        invalidateApiResourceCache(["builtin-config", session])
      }
    } catch (caught) {
      if (ownsSession() && isCurrent()) setError(normalizeAppError(caught))
    } finally {
      pending.current = false
      if (isCurrent()) setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save() }} className="max-w-lg space-y-4">
      <p className="text-sm text-muted-foreground">{t("pluginHub.personal")}</p>
      <FormField label={t("builtin.personalLimit")} description={t("builtin.limitHelp", { max })}>
        <FormControl>
          <Input
            className="h-9 max-w-40 tabular-nums max-md:h-11"
            type="number"
            min={1}
            max={max}
            value={value}
            placeholder={String(max)}
            disabled={saving}
            onChange={(event) => setValue(event.target.value)}
          />
        </FormControl>
      </FormField>
      <ErrorState
        error={error?.status === 409 ? t("builtin.limitConflict") : error}
        title={t("common.operationFailed")}
        onRetry={error?.status === 409 ? () => void reload() : undefined}
      />
      <Button disabled={saving || !changed || !valid || error?.status === 409} className="max-md:min-h-11" type="submit">
        {t("common.save")}
      </Button>
    </form>
  )
}

const environmentSelectClass = "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-base focus-visible:outline-2 focus-visible:outline-ring max-md:h-11 md:text-sm dark:bg-input/30"

function SandboxEnvironmentPreview({ token, session }: { token: string; session: string | null }) {
  const { t } = useTranslation()
  const { currentConversationId, selection } = usePluginChatSelection(session)
  const model = selection?.model
  const { workspaces } = useWorkspaceSession()
  const [space, setSpace] = useState("")
  const [environment, setEnvironment] = useState("")
  const [showCapabilities, setShowCapabilities] = useState(false)
  const packageToolRevision = usePackageToolRevision()
  const prefs = useApiResource({
    cacheKey: ["conversation-defaults", session],
    load: useCallback(() => getConversationPreferences(token), [token]),
  })
  const envs = useApiResource({
    cacheKey: ["sandbox-environments", session, space || null],
    staleTime: 0,
    load: useCallback(() => listSandboxWorkspaceEnvironments(token, space || null), [token, space]),
  })
  const machines = sandboxEnvironmentChoices(envs.data)
  const selected = machines.find(machine => machine.environmentId === environment)
  const state = environment ? selected?.availability ?? "unavailable" : null
  const canPreview = !!envs.data && state !== "unavailable"
  const active = usePageActive()
  const refresh = envs.reload
  useEffect(() => {
    if (!active || !environment || !envs.data) return
    const timer = window.setInterval(() => { void refresh() }, 15_000)
    return () => window.clearInterval(timer)
  }, [active, environment, envs.data, refresh])
  const capabilities = useApiResource({
    enabled: showCapabilities && canPreview,
    cacheKey: ["builtin-catalog", session, currentConversationId, selection?.draft, model, space, environment, state, packageToolRevision],
    staleTime: 0,
    load: useCallback(() => listConversationCapabilityCatalog(token, currentConversationId, environment || null, space || null, model), [token, currentConversationId, environment, space, model]),
  })
  const defaultEnvironment = prefs.data?.defaults_json.sandbox?.environment_id
  const defaultName = machines.find(machine => machine.environmentId === defaultEnvironment)?.label
  const delegationPlugins = capabilities.data?.items.filter(item => item.key.provider_id.startsWith("delegation-plugin/"))
  const groups = groupCapabilityCatalog(capabilities.data?.items ?? [])
  const skills = capabilities.data?.skills ?? []
  async function refreshMachine() {
    const catalog = await refresh()
    if (!catalog || !showCapabilities || !canPreview) return
    const next = sandboxEnvironmentChoices(catalog).find(item => item.environmentId === environment)
    // A readiness transition already selects and reloads a different scoped catalog.
    if (!environment || next?.availability === state) void capabilities.reload()
  }

  return (
    <FormSection title={t("builtin.environmentPreview")}>
      <p className="text-sm leading-5 text-muted-foreground">{t("builtin.sandboxServices")}</p>
      <DataState
        state={prefs.state}
        error={prefs.error}
        onRetry={prefs.reload}
        loadingFallback={<Skeleton className="h-5 w-48 max-w-full" />}
      >
        <ErrorState error={prefs.error} onRetry={prefs.reload} />
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {t("builtin.defaultEnvironment")} · {defaultEnvironment ? defaultName || t("builtin.configured") : t("chat.composer.noSandbox")}
        </p>
      </DataState>
      <div className="grid gap-4 @min-[32rem]/app-page:grid-cols-2">
        <FormField label={t("builtin.location")}>
          <FormControl>
            <select className={environmentSelectClass} value={space} onChange={(event) => { setSpace(event.target.value); setEnvironment("") }}>
              <option value="">{t("builtin.personalMachines")}</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
              ))}
            </select>
          </FormControl>
        </FormField>
        <DataState
          state={envs.state}
          error={envs.error}
          onRetry={envs.reload}
          loadingFallback={<Skeleton className="h-16 w-full max-md:h-[4.5rem]" />}
        >
          <ErrorState error={envs.error} onRetry={envs.reload} />
          <FormField label={t("builtin.environment")}>
            <FormControl>
              <select className={environmentSelectClass} value={environment} onChange={(event) => setEnvironment(event.target.value)}>
                <option value="">{t("chat.composer.noSandbox")}</option>
                {environment && !selected && <option disabled value={environment}>{t("sandboxMachine.unavailable")}</option>}
                {machines.map((item) => (
                  <option key={item.environmentId} value={item.environmentId} disabled={item.availability === "unavailable"}>
                    {item.label}
                  </option>
                ))}
              </select>
            </FormControl>
          </FormField>
        </DataState>
      </div>
      <SandboxPermissionSetting key={JSON.stringify([session, space, environment, canPreview])}
        token={token} session={session} environment={environment} machine={canPreview ? selected?.label : undefined}
        className={environmentSelectClass} />
      {session && !space && selected && canPreview && <SandboxDirectoryShares
        key={JSON.stringify([session, environment])} session={session} token={token}
        machine={selected.label} environment={environment} onChange={refreshMachine} />}
      {envs.data && <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {state && <StatusBadge status={state} tone={state === "ready" ? "success" : "warning"} label={t(`sandboxMachine.${state}`)} />}
          <Button type="button" variant="ghost" size="sm" className="max-md:min-h-11" disabled={envs.isRefreshing}
            onClick={() => void refreshMachine()}>
            <RotateCw className={cn("size-4", envs.isRefreshing && "motion-safe:animate-spin")} />{t("sandboxMachine.refresh")}
          </Button>
        </div>
        {state && state !== "ready" && <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
          {t(state === "offline" ? "sandboxMachine.optionalOffline" : "sandboxMachine.checkAccess")}
        </p>}
      </div>}
      <Collapsible open={showCapabilities && canPreview} onOpenChange={setShowCapabilities}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="outline" className="max-md:min-h-11" disabled={!canPreview}>
            {t("builtin.authorized")}
            <ChevronDown className={cn("motion-safe:transition-transform", showCapabilities && "rotate-180")} />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          {capabilities.data && <ErrorState error={capabilities.error} onRetry={capabilities.reload} className="mb-3" />}
          <DataState
            state={capabilities.state}
            error={capabilities.error}
            empty={!groups.length && !skills.length}
            emptyTitle={t("builtin.noCapabilities")}
            onRetry={capabilities.reload}
          >
            <div className="max-h-72 divide-y overflow-auto border-y text-sm">
              {groups.map(({ family, items }) => (
                <CapabilityGroup key={family} title={family === "other" ? t("builtin.tools") : family} items={items} />
              ))}
              {skills.length > 0 && <CapabilityGroup title={t("chat.composer.commandGroup.skills")} items={skills} />}
            </div>
            {state === "ready" && delegationPlugins?.length === 0 && (
              <p className="mt-2 text-sm text-muted-foreground">{t("builtin.noDelegationPlugins")}</p>
            )}
          </DataState>
        </CollapsibleContent>
      </Collapsible>
    </FormSection>
  )
}

function CapabilityGroup({ title, items }: {
  title: string
  items: { key: { provider_id: string; capability_id: string }; name: string; provider_name: string }[]
}) {
  return <section className="min-w-0 space-y-1 py-2 wrap-anywhere">
    <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
    <ul className="space-y-1">
      {items.map(item => <li key={JSON.stringify(item.key)} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="min-w-0 font-medium">{item.name}</span>
        <span className="min-w-0 text-muted-foreground">{item.provider_name}</span>
      </li>)}
    </ul>
  </section>
}

function PluginSettings({ id, data, token, session, onSaved, reload }: {
  id: Exclude<BuiltinId, "web">
  data: Builtins
  token: string
  session: string | null
  onSaved: (preference: Preference) => void
  reload: () => Promise<unknown>
}) {
  const { t } = useTranslation()
  const d = data.deployment
  switch (id) {
    case "subagents":
      return (
        <div className="space-y-8">
          <LimitEditor key={data.subagent.revision} token={token} session={session} data={data} onSaved={onSaved} reload={reload} />
          <DeploymentSettings values={[
            [t("builtin.depth"), d.subagent_depth],
            [t("builtin.effectiveLimit"), Math.min(d.subagent_concurrency, data.subagent.max_concurrency ?? d.subagent_concurrency)],
            [t("builtin.inherit"), t("builtin.parentModel")],
            [t("builtin.wait"), `${d.subagent_wait_ms / 1000} s`],
          ]} />
        </div>
      )
    case "long-task":
      return data.long_task ? <LongTaskSettings policy={data.long_task} /> : null
    case "loop":
      return <DeploymentSettings values={[
        [t("builtin.parallel"), d.tool_parallel],
        [t("builtin.turns"), d.max_turns === 0 ? t("pluginHub.unlimited") : d.max_turns],
      ]} />
    case "sandbox":
      return (
        <div className="space-y-8">
          <SandboxEnvironmentPreview token={token} session={session} />
          <DeploymentSettings values={[
            [t("builtin.sandbox"), t(d.sandbox_enabled ? "builtin.enabled" : "builtin.disabled")],
            [t("builtin.timeout"), `${d.command_timeout_seconds} s`],
            [t("builtin.yield"), `${d.terminal_yield_ms} ms`],
            [t("builtin.output"), `${d.terminal_output_bytes.toLocaleString()} B`],
          ]} />
        </div>
      )
  }
}

export function BuiltinPluginsPage() {
  const { accessToken, currentSessionId } = useAuthSession()
  if (!accessToken || !currentSessionId) return null
  return <PluginManager key={currentSessionId} accessToken={accessToken} currentSessionId={currentSessionId} />
}

function PluginManager({ accessToken, currentSessionId }: { accessToken: string; currentSessionId: string }) {
  const { t } = useTranslation()
  const { currentUser, refreshAppData } = useAuthSession()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const page = params.get("page")
  const selected = page === null ? params.get("plugin") : "page:" + page
  const session = { accessToken, expectedSessionId: currentSessionId }
  const requested = selected === null ? params.get("catalog") === "official" : selected.startsWith("official:")
  const packages = usePackageManager(session, selected, requested)
  const { official } = packages
  const discover = requested && packages.resource?.data?.admin !== false
  const settings = plugins.filter(plugin => packages.builtin.has(plugin.id))
  const builtin = settings.find(plugin => plugin.id === selected)
  const addPluginButton = useRef<HTMLButtonElement>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [installerOpen, setInstallerOpen] = useState(false)
  useLayoutEffect(() => { setInstallerOpen(false); setOptionsOpen(false) }, [selected, discover])

  // The address selects an entry from this session's catalog. Never use it
  // directly as a provider, installation or write target.
  const showWorkbench = !discover && (selected === null || selected.startsWith("source:"))
  const showMachines = !discover && (selected === null || selected.startsWith("delegation:") || selected.startsWith("package:"))
  const workbenchCatalog = useWorkbenchPluginCatalog(showWorkbench)
  const managed = useApiResource({
    enabled: showMachines,
    cacheKey: ["delegation-plugins", currentSessionId],
    load: useCallback(() => readDelegationPlugins(accessToken), [accessToken]),
  })
  const resource = useApiResource({
    enabled: Boolean(builtin && builtin.id !== "web"),
    cacheKey: ["builtin-config", currentSessionId],
    load: useCallback(
      () => requestApiJson<Builtins>("/gateway/v1/plugins/builtins", { accessToken, expectedSessionId: currentSessionId }),
      [accessToken, currentSessionId],
    ),
  })
  const loading = (!!packages.resource && !packages.resource.data && !packages.resource.error) ||
    (discover && !!packages.resource?.data?.admin && !official.resource.data && !official.resource.error) ||
    (showWorkbench && !workbenchCatalog.data && !workbenchCatalog.error) ||
    (showMachines && !managed.data && !managed.error)
  const refreshing = managed.isRefreshing || workbenchCatalog.isRefreshing || packages.resource?.isRefreshing || official.resource.isRefreshing
  const { back, search, query, setQuery, filter, setFilter, filters, matches, goBack, installed, row } =
    usePluginNavigation(currentSessionId, selected, loading, discover)
  const workbench = useWorkbenchPlugins(workbenchCatalog, selected)
  const machines = useDelegationPlugins({
    selected, goBack, token: accessToken, session: currentSessionId,
    canConfigureProxy: currentUser?.role === "admin",
    onProxyPermissionDenied: () => { void refreshAppData({ fresh: true }) },
    data: managed.data, error: managed.error, loading: managed.isLoading,
    installerOpen, openInstaller: () => setInstallerOpen(true), addButton: addPluginButton, closeInstaller: () => setInstallerOpen(false),
    reload: managed.reload,
    onChanged(plugin) {
      managed.setData(current => ({
        targets: current?.targets ?? [],
        plugins: [
          ...(current?.plugins ?? []).filter(item =>
            item.provider_id !== plugin.provider_id || item.plugin_id !== plugin.plugin_id),
          plugin,
        ],
      }))
      void managed.reload()
    },
  })
  const builtins = settings.map((entry): PluginEntry => {
    const { id, title, summary, icon: Icon, tone } = entry
    const missingPolicy = id === "long-task" && !resource.data?.long_task
    return {
      keywords: "keywords" in entry ? [...entry.keywords] : undefined,
      id, kind: "builtin", attributes: { "data-host-package": packages.builtin.get(id)!.manifest.id }, title: t(title), description: t(summary), icon: <Icon className={tone} />,
      detail: {
        content: id === "web" ? <>
          <p className="text-sm text-muted-foreground">{t(currentUser?.role === "admin" ? "pluginHub.platformAdmin" : "pluginHub.platform")}</p>
          <WebPluginSettings token={accessToken} session={currentSessionId} admin={currentUser?.role === "admin"} />
        </> : <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
          {resource.data && <ErrorState
            error={resource.error ?? (missingPolicy ? t("builtin.longTaskUnavailable") : null)}
            onRetry={resource.reload} retryDisabled={resource.state === "refreshing"} />}
          {resource.data && <PluginSettings id={id} token={accessToken} session={currentSessionId} data={resource.data}
            reload={resource.reload} onSaved={subagent => resource.setData(current => {
              const previous = current ?? resource.data!
              return previous.subagent.revision > subagent.revision ? previous : { ...previous, subagent }
            })} />}
        </DataState>,
      },
    }
  })
  if (page !== null) return <PackagePage id={page} session={session} operations={packages.operations} />
  const extensions = [...machines.catalog(packages.entries)]
  for (const entry of workbench.entries) {
    if (entry.kind !== "source") {
      extensions.push(entry)
      continue
    }
    const source = packages.builtin.get(entry.id === "source:sandbox" ? "machine" : "space")
    if (source) builtins.push({
      ...entry, attributes: { ...entry.attributes, "data-host-package": source.manifest.id },
    })
  }
  const requestedPlatform = params.get("botPlatform") ?? ""
  const returnPlatform = botPlatforms.includes(requestedPlatform) && [imPackage, requestedPlatform].some(id =>
    selected === "package:" + id || selected === "official:" + id) ? requestedPlatform : ""
  function returnToBots() {
    void navigate(botPath(returnPlatform) + "&add=1", { replace: true })
  }
  const dialogs = <>
    {packages.renderDialog(request => {
      if (selected !== null && !request.official && !returnPlatform) return
      setFilter("all")
      if (returnPlatform) returnToBots()
      else if (request.official) installed(request.id)
      else setQuery("")
    })}
    {returnPlatform && <Button type="button" variant="outline" className="max-md:min-h-11"
      onClick={returnToBots}>{t("bots.backToBots")}</Button>}
    {machines.dialog}
  </>
  const error = workbenchCatalog.error
    ? <ErrorState error={workbenchCatalog.error} onRetry={workbenchCatalog.reload} /> : null
  if (selected !== null) {
    if (discover) {
      const entry = official.entries.find(item => item.id === selected)
      return <PluginDetailPage key={selected} entry={entry} back={back} goBack={goBack} loading={loading}
        error={<>
          {packages.feedback}
          {official.feedback}
          {!entry && !packages.resource?.error && !official.resource.error &&
            <DataState state={loading ? "loading" : "success"} empty emptyTitle={t("pluginHub.unavailable")}>{null}</DataState>}
        </>}>
        {dialogs}
      </PluginDetailPage>
    }
    const entry = [...builtins, ...extensions].find(item => item.id === selected) ?? machines.legacyDetail
    return <PluginDetailPage key={selected} entry={entry} back={back} goBack={goBack}
      loading={loading} error={packages.resource?.error || selected.startsWith("package:") ? packages.feedback : error ?? machines.error}>
      {dialogs}
    </PluginDetailPage>
  }

  const builtinRows = discover ? [] : builtins.filter(matches)
  const matching = (discover ? official.entries : extensions).filter(matches)
  const botEntries = discover ? matching.filter(item => isBotPackage(item.attributes?.["data-official-id"] ?? "")) : []
  const extensionRows = matching.filter(item => !botEntries.includes(item))
  function showOfficial() {
    setQuery("")
    setFilter("all")
    void navigate(officialPath)
  }
  return (
    <AppPage contentClassName="max-w-5xl" title={t("builtin.title")} actions={
      <>
        <Button type="button" variant="outline" size="toolbar" className="max-md:w-11 max-md:p-0" aria-label={t("common.refresh")}
          disabled={loading || refreshing}
          onClick={() => {
            if (discover) {
              void Promise.all([official.resource.reload(), packages.resource?.reload()])
              return
            }
            // Detail queries stay lazy but explicit refresh must expire their snapshots.
            invalidateApiResourceCache(["builtin-config", currentSessionId], true)
            invalidateApiResourceCache(["web-plugin-settings", currentSessionId, currentUser?.role === "admin"], true)
            void Promise.all([managed.reload(), workbenchCatalog.reload(), packages.resource?.reload()])
          }}>
          <RotateCw className={refreshing ? "motion-safe:animate-spin" : ""} />
          <span className="max-md:sr-only">{t("common.refresh")}</span>
        </Button>
        {!discover && <div className="inline-flex items-center">
          <Button ref={addPluginButton} type="button" size="toolbar" className="rounded-e-none max-md:min-h-11"
            disabled={!accessToken || !currentSessionId} onClick={packages.upload ? showOfficial : () => setOptionsOpen(true)}>
            <Plus aria-hidden="true" />
            {t("delegationPlugins.add")}
          </Button>
          <DropdownMenu open={optionsOpen} onOpenChange={setOptionsOpen}>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="toolbar" aria-label={t("workbenchPlugins.addOptions")} data-package-options
                disabled={!accessToken || !currentSessionId}
                className="w-8 rounded-s-none border-s border-s-primary-foreground/25 px-0 max-md:min-h-11 max-md:w-11">
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[min(70dvh,var(--radix-dropdown-menu-content-available-height))] w-max max-w-[calc(100vw-2rem)] overflow-y-auto max-md:[&>[role=menuitem]]:min-h-11">
              {packages.upload && <DropdownMenuItem onSelect={showOfficial}>{t("official.title")}</DropdownMenuItem>}
              {packages.upload && <DropdownMenuItem onSelect={packages.upload} data-package-upload>
                {t("packages.upload")}
              </DropdownMenuItem>}
              {packages.entries.some(entry => entry.kind === "available" && entry.action) &&
                <DropdownMenuItem onSelect={() => { setQuery(""); setFilter("available") }}>
                  {t("pluginHub.approvedPlugins")}
                </DropdownMenuItem>}
              <DropdownMenuItem data-runner-setup onSelect={() => setInstallerOpen(true)}>
                {t("pluginHub.fromGithub")}
              </DropdownMenuItem>
              {workbenchCatalog.data?.exports?.map(manifest => (
                <DropdownMenuItem asChild key={manifest.id}>
                  <a className="wrap-anywhere" download={manifest.id + ".json"}
                    href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(manifest))}>
                    {t("pluginHub.exportManifest", { name: manifest.name })}
                  </a>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => void navigate(draftPath, {
                state: { showCompactChat: true, pluginDraftSession: currentSessionId },
              })}>{t("pluginHub.create")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>}
      </>
    }>
      {packages.resource?.data?.admin && <nav aria-label={t("builtin.title")} className="flex flex-wrap gap-1">
        <Button asChild size="toolbar" variant={discover ? "ghost" : "secondary"}>
          <Link to="/plugins" aria-current={!discover ? "page" : undefined}>{t("official.local")}</Link>
        </Button>
        <Button asChild size="toolbar" variant={discover ? "secondary" : "ghost"}>
          <Link to={officialPath} data-official-catalog aria-current={discover ? "page" : undefined}>{t("official.title")}</Link>
        </Button>
      </nav>}
      <div className="flex h-8 min-w-0 gap-2 max-md:h-11 @max-[40rem]/app-page:h-11">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground @max-[26rem]/app-page:hidden" />
          <Input ref={search} type="search" aria-label={t("pluginHub.search")} placeholder={t("pluginHub.searchPlaceholder")}
            value={query} className="h-full max-md:placeholder:text-sm md:text-[13px] @min-[26rem]/app-page:ps-8"
            onChange={event => setQuery(event.target.value)} />
        </div>
        <div className="relative flex max-w-1/2 items-center">
          <select className={cn(buttonVariants({ variant: filter === "all" ? "ghost" : "secondary", size: "toolbar" }),
            "block h-full max-w-full cursor-pointer appearance-none field-sizing-content truncate pe-7 transition-colors max-md:pe-8 max-md:text-base dark:scheme-dark forced-colors:appearance-auto")}
            value={filter} aria-label={t("pluginHub.filter")} onChange={event => setFilter(event.target.value)}>
            {filters.map(kind =>
              <option key={kind} value={kind}>{t(discover && kind === "available" ? "packages.notInstalled" : `pluginHub.${kind}`)}</option>)}
          </select>
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute end-2.5 size-[13px] max-md:size-4 forced-colors:hidden" />
        </div>
      </div>
      {builtinRows.length > 0 && <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("builtin.builtins")}</h2>
        <ul className="grid grid-cols-1 gap-0.5">
          <Contribution name="plugins.item" id="catalog">
            {builtinRows.map(entry => <PluginCatalogRow key={entry.id} entry={entry} {...row} />)}
          </Contribution>
        </ul>
      </section>}
      {!discover && <>{error}{machines.error}</>}{packages.feedback}
      {discover && official.feedback}
      {botEntries.length > 0 && <section data-official-bots className="space-y-2 rounded-xl border px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{t("bots.bundle")}</h2>
          <Button asChild variant="outline" size="sm" className="max-md:min-h-11">
            <Link to="/channels">{t("packages.manage")}</Link>
          </Button>
        </div>
        <p className="text-[13px] leading-[18px] text-muted-foreground">{t("bots.bundleHint")}</p>
        <ul className="grid grid-cols-1 gap-0.5">
          {botEntries.map(entry => <PluginCatalogRow key={entry.id} entry={entry} {...row} />)}
        </ul>
      </section>}
      {extensionRows.length > 0 && <section data-workbench-plugins={!discover || undefined} data-official-plugins={discover || undefined} className="space-y-2">
        {!discover && <h2 className="text-sm font-medium">{t("workbenchPlugins.title")}</h2>}
        <ul className="grid grid-cols-1 gap-0.5">
          <Contribution name="plugins.item" id="catalog">
            {extensionRows.map(entry => <PluginCatalogRow key={entry.id} entry={entry} {...row} />)}
          </Contribution>
        </ul>
      </section>}
      {loading && <DataState state="loading">{null}</DataState>}
      {!loading && !packages.resource?.error && !official.resource.error && !error && !machines.error && !builtinRows.length && !matching.length &&
        <p className="py-8 text-center text-sm text-muted-foreground">{t("pluginHub.empty")}</p>}
      {dialogs}
    </AppPage>
  )
}

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { ArrowLeft, Boxes, ChevronDown, Globe2, Plus, RotateCw, Terminal, Workflow } from "lucide-react"
import { draftPath } from "@/routes/conversation-path"
import type { PluginFilter } from "@/features/plugins/plugin-details"
import { Contribution } from "@/app/dsh/frame-seats"
import { AppPage, DataState, ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { DelegationPluginManager } from "@/features/plugins/delegation-plugin-manager"
import { readDelegationPlugins } from "@/features/plugins/delegation-plugin-api"
import { WebPluginSettings } from "@/features/plugins/web-plugin-settings"
import { getConversationPreferences, listConversationCapabilityCatalog, listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"
import { WorkbenchPluginManager } from "@/features/plugins/workbench-plugin-manager"
import { PluginCatalogRow } from "@/features/plugins/plugin-catalog-row"
import { useWorkbenchPluginCatalog } from "@/features/plugins/workbench-plugin-api"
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
type Builtins = { deployment: Policy; subagent: Preference }

const plugins = [
  { id: "subagents", title: "builtin.subagents", summary: "builtin.subagentsSummary", icon: Boxes, tone: "text-indigo-600 dark:text-indigo-400" },
  { id: "web", title: "builtin.web", summary: "builtin.webSummary", icon: Globe2, tone: "text-teal-700 dark:text-teal-400" },
  { id: "loop", title: "builtin.loop", summary: "builtin.loopSummary", icon: Workflow, tone: "text-violet-600 dark:text-violet-400" },
  { id: "sandbox", title: "builtin.sandbox", summary: "builtin.sandboxSummary", icon: Terminal, tone: "text-sky-700 dark:text-sky-400" },
] as const

type BuiltinId = (typeof plugins)[number]["id"]

function DeploymentSettings({ values }: { values: [string, ReactNode][] }) {
  const { t } = useTranslation()
  return (
    <FormSection title={t("builtin.deployment")}>
      <p className="text-sm text-muted-foreground">{t("pluginHub.deploy")}</p>
      <dl className="grid gap-x-8 gap-y-4 @min-[20rem]/app-page:grid-cols-2">
        {values.map(([label, value]) => (
          <div key={label} className="min-w-0 space-y-1 wrap-anywhere">
            <dt className="text-[13px] leading-5 text-muted-foreground">{label}</dt>
            <dd className="text-sm leading-5 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </FormSection>
  )
}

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
  const { currentConversationId } = useConversationSession()
  const { workspaces } = useWorkspaceSession()
  const [space, setSpace] = useState("")
  const [environment, setEnvironment] = useState("")
  const [showCapabilities, setShowCapabilities] = useState(false)
  const prefs = useApiResource({
    cacheKey: ["conversation-defaults", session],
    load: useCallback(() => getConversationPreferences(token), [token]),
  })
  const envs = useApiResource({
    cacheKey: ["sandbox-environments", session, space || null],
    load: useCallback(() => listSandboxWorkspaceEnvironments(token, space || null), [token, space]),
  })
  const capabilities = useApiResource({
    enabled: showCapabilities,
    cacheKey: ["builtin-catalog", session, currentConversationId, space, environment],
    load: useCallback(() => listConversationCapabilityCatalog(token, currentConversationId, environment || null, space || null), [token, currentConversationId, environment, space]),
  })
  const providerNames = new Map(envs.data?.providers.map((provider) => [provider.provider_id, provider.display_name]))
  const defaultEnvironment = prefs.data?.defaults_json.sandbox?.environment_id
  const defaultProvider = defaultEnvironment && envs.data?.environments.find((item) => item.environment_id === defaultEnvironment)
  const defaultName = defaultProvider ? providerNames.get(defaultProvider.provider_id) : null
  const delegationPlugins = capabilities.data?.items.filter(item => item.key.provider_id.startsWith("delegation-plugin/"))

  return (
    <FormSection title={t("builtin.environmentPreview")}>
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
                {envs.data?.environments.map((item) => (
                  <option key={item.environment_id} value={item.environment_id}>
                    {providerNames.get(item.provider_id) || item.environment_id}
                  </option>
                ))}
              </select>
            </FormControl>
          </FormField>
        </DataState>
      </div>
      <Collapsible open={showCapabilities} onOpenChange={setShowCapabilities}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="outline" className="max-md:min-h-11" disabled={!envs.data}>
            {t("builtin.authorized")}
            <ChevronDown className={cn("motion-safe:transition-transform", showCapabilities && "rotate-180")} />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          {capabilities.data && <ErrorState error={capabilities.error} onRetry={capabilities.reload} className="mb-3" />}
          <DataState
            state={capabilities.state}
            error={capabilities.error}
            empty={capabilities.data?.items.length === 0}
            emptyTitle={t("builtin.noCapabilities")}
            onRetry={capabilities.reload}
          >
            <ul className="max-h-60 divide-y overflow-auto border-y text-sm">
              {capabilities.data?.items.map((item) => (
                <li key={JSON.stringify(item.key)} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 wrap-anywhere">
                  <span className="min-w-0 font-medium">{item.name}</span>
                  <span className="min-w-0 text-muted-foreground">{item.provider_name}</span>
                </li>
              ))}
            </ul>
            {environment && delegationPlugins?.length === 0 && (
              <p className="mt-2 text-sm text-muted-foreground">{t("builtin.noDelegationPlugins")}</p>
            )}
          </DataState>
        </CollapsibleContent>
      </Collapsible>
    </FormSection>
  )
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
  const { t } = useTranslation()
  const { accessToken, currentSessionId, currentUser, refreshAppData } = useAuthSession()
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const selected = plugins.find((plugin) => plugin.id === params.get("plugin"))
  const selectedId = selected?.id
  const webSelected = selectedId === "web"
  const back = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const previousPlugin = useRef<BuiltinId | null>(null)
  const addPluginButton = useRef<HTMLButtonElement>(null)
  const manifestInput = useRef<HTMLInputElement>(null)
  const [pasteSession, setPasteSession] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("all")
  const search = query.trim().toLocaleLowerCase()
  const matches: PluginFilter = (kind, ...terms) => (filter === "all" || filter === kind) &&
    (!search || terms.some(term => term.toLocaleLowerCase().includes(search)))
  const [installerSession, setInstallerSession] = useState<string | null>(null)
  const workbenchCatalog = useWorkbenchPluginCatalog(!selected)
  const resource = useApiResource({
    enabled: Boolean(accessToken && !webSelected),
    cacheKey: ["builtin-config", currentSessionId],
    load: useCallback(
      () => requestApiJson<Builtins>("/gateway/v1/plugins/builtins", { accessToken }),
      [accessToken],
    ),
  })
  const managed = useApiResource({
    enabled: Boolean(accessToken && !selected),
    cacheKey: ["delegation-plugins", currentSessionId],
    load: useCallback(() => readDelegationPlugins(accessToken), [accessToken]),
  })
  const refreshing = resource.isRefreshing || managed.isRefreshing || workbenchCatalog.isRefreshing
  useLayoutEffect(() => {
    if (selected) {
      if (previousPlugin.current !== selected.id) back.current?.focus()
      previousPlugin.current = selected.id
      return
    }
    if (!previousPlugin.current || !list.current) return
    const row = list.current.querySelector<HTMLAnchorElement>(`[data-builtin-plugin="${previousPlugin.current}"]`)
    previousPlugin.current = null
    if (document.activeElement === document.body) row?.focus()
  }, [selected, resource.state])

  return (
    <AppPage
      contentClassName="max-w-5xl"
      title={t(selected?.title ?? "builtin.title")}
      description={selected ? t(selected.summary) : undefined}
      breadcrumbs={selected ? (
        <Button ref={back} variant="ghost" className="-ms-2 px-2 text-muted-foreground max-md:min-h-11" onClick={() => {
          if (location.state?.fromPluginList === true) void navigate(-1)
          else void navigate("/plugins", { replace: true })
        }}>
          <ArrowLeft />{t("builtin.back")}
        </Button>
      ) : undefined}
      actions={selected ? undefined : (
        <>
          <Button type="button" variant="outline" size="toolbar" className="max-md:w-11 max-md:p-0" aria-label={t("common.refresh")}
            disabled={resource.isLoading || refreshing}
            onClick={() => void Promise.all([resource.reload(), managed.reload(), workbenchCatalog.reload()])}>
            <RotateCw className={refreshing ? "motion-safe:animate-spin" : ""} />
            <span className="max-md:sr-only">{t("common.refresh")}</span>
          </Button>
          <div className="inline-flex items-center">
            <Button ref={addPluginButton} type="button" size="toolbar" className="rounded-e-none max-md:min-h-11"
              disabled={!accessToken || !currentSessionId} onClick={() => setInstallerSession(currentSessionId)}>
              <Plus aria-hidden="true" />
              {t("delegationPlugins.add")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="toolbar" aria-label={t("workbenchPlugins.addOptions")}
                  disabled={!accessToken || !currentSessionId}
                  className="w-8 rounded-s-none border-s border-s-primary-foreground/25 px-0 max-md:min-h-11 max-md:w-11">
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-max max-w-[calc(100vw-2rem)] max-md:[&>[role=menuitem]]:min-h-11">
                <DropdownMenuItem onSelect={() => setInstallerSession(currentSessionId)}>
                  {t("pluginHub.fromGithub")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!workbenchCatalog.data} onSelect={() => manifestInput.current?.click()}>
                  {t("workbenchPlugins.import")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!workbenchCatalog.data} onSelect={() => setPasteSession(currentSessionId)}>
                  {t("pluginHub.paste")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void navigate(draftPath, {
                  state: { showCompactChat: true, pluginDraftSession: currentSessionId },
                })}>{t("pluginHub.create")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
    >
      {!selected && <div className="flex min-w-0 items-center gap-2">
        <Input type="search" aria-label={t("pluginHub.search")} placeholder={t("pluginHub.search")} value={query}
          className="min-w-0 flex-1" onChange={event => setQuery(event.target.value)} />
        <select className="h-9 max-w-[46%] rounded-lg border border-input bg-background px-2 text-sm max-md:h-11"
          value={filter} aria-label={t("pluginHub.filter")} onChange={event => setFilter(event.target.value)}>
          {(["all", "builtin", "installed", "available", "source"] as const).map(kind =>
            <option key={kind} value={kind}>{t(`pluginHub.${kind}`)}</option>)}
        </select>
      </div>}
      {resource.data && <ErrorState error={resource.error} onRetry={resource.reload} />}
      {webSelected ? accessToken && currentSessionId && (
        <div className="max-w-2xl">
          <p className="mb-4 text-sm text-muted-foreground">{t(currentUser?.role === "admin" ? "pluginHub.platformAdmin" : "pluginHub.platform")}</p>
          <WebPluginSettings key={currentSessionId}
            token={accessToken} session={currentSessionId} admin={currentUser?.role === "admin"} />
        </div>
      ) : <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
        {selectedId ? resource.data && accessToken && (
          <div className="max-w-2xl">
            <PluginSettings
              key={`${currentSessionId}:${selectedId}`}
              id={selectedId}
              token={accessToken}
              session={currentSessionId}
              data={resource.data}
              reload={resource.reload}
              onSaved={(subagent) => resource.setData((current) => {
                const previous = current ?? resource.data!
                return previous.subagent.revision > subagent.revision ? previous : { ...previous, subagent }
              })}
            />
          </div>
        ) : (
          <section className="space-y-3 has-[ul:empty]:hidden">
            <h2 className="text-sm font-medium">{t("builtin.builtins")}</h2>
            <ul ref={list} className="grid grid-cols-1 gap-0.5">
              {plugins.filter(plugin => matches("builtin", plugin.id, t(plugin.title), t(plugin.summary))).map(({ id, title, summary, icon: Icon, tone }) => (
                <Contribution key={id} name="plugins.item" id={id}>
                  <PluginCatalogRow title={t(title)} description={t(summary)} icon={<Icon className={tone} />}
                    link={{ to: `/plugins?plugin=${id}`, state: { fromPluginList: true }, "data-builtin-plugin": id }} />
                </Contribution>
              ))}
            </ul>
          </section>
        )}
      </DataState>}
      {!selected && accessToken && currentSessionId && (
        <section key={currentSessionId} data-workbench-plugins className="space-y-2 [&:not(:has(ul>li:not([hidden])))>h2]:hidden [&:has(ul>li:not([hidden]))>p]:hidden">
          <h2 className="text-sm font-medium">{t("workbenchPlugins.title")}</h2>
          <ul className="grid grid-cols-1 gap-0.5">
            <WorkbenchPluginManager catalog={workbenchCatalog} fileInput={manifestInput} matches={matches}
              paste={pasteSession === currentSessionId} onClosePaste={() => setPasteSession(null)} />
            <DelegationPluginManager
              matches={matches}
              token={accessToken}
              session={currentSessionId}
              canConfigureProxy={currentUser?.role === "admin"}
              onProxyPermissionDenied={() => { void refreshAppData({ fresh: true }) }}
              data={managed.data}
              error={managed.error}
              loading={managed.isLoading}
              installerOpen={installerSession === currentSessionId}
              addButton={addPluginButton}
              closeInstaller={() => setInstallerSession(null)}
              reload={managed.reload}
              onChanged={(plugin) => {
                managed.setData((current) => ({
                  targets: current?.targets ?? [],
                  plugins: [
                    ...(current?.plugins ?? []).filter((item) =>
                      item.provider_id !== plugin.provider_id || item.plugin_id !== plugin.plugin_id),
                    plugin,
                  ],
                }))
                void managed.reload()
              }}
            />
          </ul>
          {!workbenchCatalog.isLoading && !managed.isLoading && !resource.isLoading &&
            !plugins.some(plugin => matches("builtin", plugin.id, t(plugin.title), t(plugin.summary))) &&
            <p className="py-8 text-center text-sm text-muted-foreground">{t("pluginHub.empty")}</p>}
        </section>
      )}
    </AppPage>
  )
}

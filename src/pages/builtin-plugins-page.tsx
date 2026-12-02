import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { ArrowLeft, Boxes, ChevronDown, ChevronRight, Globe2, RotateCw, Terminal, Workflow } from "lucide-react"
import { Contribution } from "@/app/dsh/frame-seats"
import { AppPage, DataState, ErrorState, FormField } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { getConversationPreferences, listConversationCapabilityCatalog, listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"
import { cn } from "@/lib/utils"

type Policy = {
  subagent_depth: number
  subagent_concurrency: number
  subagent_wait_ms: number
  search_enabled: boolean
  search_strategy: string
  search_providers: string[]
  default_search_provider: string | null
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
  { id: "subagents", title: "builtin.subagents", summary: "builtin.subagentsSummary", icon: Boxes, tone: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400" },
  { id: "web", title: "builtin.web", summary: "builtin.webSummary", icon: Globe2, tone: "bg-teal-500/10 text-teal-700 dark:text-teal-400" },
  { id: "loop", title: "builtin.loop", summary: "builtin.loopSummary", icon: Workflow, tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400" },
  { id: "sandbox", title: "builtin.sandbox", summary: "builtin.sandboxSummary", icon: Terminal, tone: "bg-sky-500/10 text-sky-700 dark:text-sky-400" },
] as const

type BuiltinId = (typeof plugins)[number]["id"]

function DeploymentSettings({ values }: { values: [string, ReactNode][] }) {
  const { t } = useTranslation()
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold">{t("builtin.deployment")}</h2>
      <dl className="divide-y rounded-lg border text-sm">
        {values.map(([label, value]) => (
          <div key={label} className="grid gap-x-6 gap-y-1 px-4 py-3 @min-[32rem]/app-page:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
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
    <form onSubmit={(event) => { event.preventDefault(); void save() }} className="space-y-3">
      <FormField label={t("builtin.personalLimit")} description={t("builtin.limitHelp", { max })}>
        <FormControl>
          <Input
            className="max-w-48"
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
      <Button disabled={saving || !changed || !valid || error?.status === 409} size="sm" type="submit">{t("common.save")}</Button>
    </form>
  )
}

const environmentSelectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring"

function SandboxSettings({ policy, token, session }: { policy: Policy; token: string; session: string | null }) {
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

  return (
    <div className="space-y-6">
      <DeploymentSettings values={[
        [t("builtin.sandbox"), t(policy.sandbox_enabled ? "builtin.enabled" : "builtin.disabled")],
        [t("builtin.timeout"), `${policy.command_timeout_seconds} s`],
        [t("builtin.yield"), `${policy.terminal_yield_ms} ms`],
        [t("builtin.output"), `${policy.terminal_output_bytes.toLocaleString()} B`],
      ]} />
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">{t("builtin.environmentPreview")}</h2>
        <DataState state={prefs.state} error={prefs.error} onRetry={prefs.reload}>
          <ErrorState error={prefs.error} onRetry={prefs.reload} />
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {t("builtin.defaultEnvironment")} · {defaultEnvironment ? defaultName || t("builtin.configured") : t("chat.composer.noSandbox")}
          </p>
        </DataState>
        <div className="grid gap-3 @min-[32rem]/app-page:grid-cols-2">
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
          <DataState state={envs.state} error={envs.error} onRetry={envs.reload}>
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
            <Button type="button" size="sm" variant="outline" disabled={!envs.data}>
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
              <ul className="max-h-60 divide-y overflow-auto rounded-md border text-sm">
                {capabilities.data?.items.map((item) => (
                  <li key={JSON.stringify(item.key)} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 wrap-anywhere">
                    <span className="min-w-0 font-medium">{item.name}</span>
                    <span className="min-w-0 text-sm text-muted-foreground">{item.provider_name}</span>
                  </li>
                ))}
              </ul>
            </DataState>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </div>
  )
}

function PluginSettings({ id, data, token, session, onSaved, reload }: {
  id: BuiltinId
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
        <div className="space-y-6">
          <LimitEditor key={data.subagent.revision} token={token} session={session} data={data} onSaved={onSaved} reload={reload} />
          <DeploymentSettings values={[
            [t("builtin.depth"), d.subagent_depth],
            [t("builtin.effectiveLimit"), Math.min(d.subagent_concurrency, data.subagent.max_concurrency ?? d.subagent_concurrency)],
            [t("builtin.inherit"), t("builtin.parentModel")],
            [t("builtin.wait"), `${d.subagent_wait_ms / 1000} s`],
          ]} />
        </div>
      )
    case "web":
      return <DeploymentSettings values={[
        [t("builtin.search"), d.search_enabled ? d.search_providers.join(", ") || t("builtin.unavailable") : t("builtin.disabled")],
        [t("builtin.strategy"), d.search_strategy],
        [t("builtin.defaultProvider"), d.default_search_provider || "—"],
        [t("builtin.fetch"), <code>web.fetch</code>],
      ]} />
    case "loop":
      return <DeploymentSettings values={[
        [t("builtin.parallel"), d.tool_parallel],
        [t("builtin.turns"), d.max_turns],
      ]} />
    case "sandbox":
      return <SandboxSettings token={token} session={session} policy={d} />
  }
}

export function BuiltinPluginsPage() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const selected = plugins.find((plugin) => plugin.id === params.get("plugin"))
  const back = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const previousPlugin = useRef<BuiltinId | null>(null)
  const resource = useApiResource({
    enabled: Boolean(accessToken),
    cacheKey: ["builtin-config", currentSessionId],
    load: useCallback(
      () => requestApiJson<Builtins>("/gateway/v1/plugins/builtins", { accessToken }),
      [accessToken],
    ),
  })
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
        <Button variant="outline" className="max-md:size-11 max-md:p-0" aria-label={t("common.refresh")}
          disabled={resource.isLoading || resource.isRefreshing} onClick={() => void resource.reload()}>
          <RotateCw className={resource.isRefreshing ? "motion-safe:animate-spin" : ""} />
          <span className="max-md:sr-only">{t("common.refresh")}</span>
        </Button>
      )}
    >
      {resource.data && <ErrorState error={resource.error} onRetry={resource.reload} />}
      <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
        {selected ? resource.data && accessToken && (
          <PluginSettings
            key={`${currentSessionId}:${selected.id}`}
            id={selected.id}
            token={accessToken}
            session={currentSessionId}
            data={resource.data}
            reload={resource.reload}
            onSaved={(subagent) => resource.setData((current) => {
              const previous = current ?? resource.data!
              return previous.subagent.revision > subagent.revision ? previous : { ...previous, subagent }
            })}
          />
        ) : (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">{t("builtin.builtins")}</h2>
            <ul ref={list} className="divide-y rounded-xl border">
              {plugins.map(({ id, title, summary, icon: Icon, tone }) => (
                <li key={id}>
                  <Contribution name="plugins.item" id={id}>
                    <Link
                      to={`/plugins?plugin=${id}`}
                      state={{ fromPluginList: true }}
                      data-builtin-plugin={id}
                      className="flex items-center gap-3 rounded-lg px-3 py-3 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[32rem]/app-page:px-4"
                    >
                      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", tone)}>
                        <Icon aria-hidden="true" className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        <span className="block text-sm font-medium">{t(title)}</span>
                        <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{t(summary)}</span>
                      </span>
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </Contribution>
                </li>
              ))}
            </ul>
          </section>
        )}
      </DataState>
    </AppPage>
  )
}

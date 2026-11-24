import { useCallback, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Activity, Boxes, Search, TerminalSquare } from "lucide-react"
import { Contribution } from "@/app/dsh/frame-seats"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import {
  listConversationCapabilityCatalog,
  getConversationPreferences,
  listSandboxWorkspaceEnvironments,
} from "@/lib/api/api-client"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useApiResource } from "@/lib/app/use-api-resource"
import { DataState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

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
function Field({ name, children }: { name: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-[minmax(8rem,2fr)_3fr] gap-3 border-b py-2">
      <dt className="text-muted-foreground">{t(`builtin.${name}`)}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  )
}
function Card({
  id,
  icon,
  children,
}: {
  id: "subagents" | "web" | "loop" | "sandbox"
  icon: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <Contribution name="plugins.item" id={id}>
      <details className="group py-2" data-builtin-plugin={id}>
        <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md p-2 hover:bg-muted">
          <span className="inline-flex size-10 items-center justify-center rounded-lg border text-primary">
            {icon}
          </span>
          <span className="font-medium">{t(`builtin.${id}`)}</span>
        </summary>
        <div className="ml-2 max-w-2xl space-y-3 p-3 text-sm sm:ml-14">{children}</div>
      </details>
    </Contribution>
  )
}
function LimitEditor({ token, data, reload }: { token: string; data: Builtins; reload(): Promise<unknown> }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(data.subagent.max_concurrency?.toString() || "")
  const [saving, setSaving] = useState(false),
    [feedback, setFeedback] = useState("")
  async function save() {
    const limit = value.trim() === "" ? null : Number(value)
    if (
      limit !== null &&
      (!Number.isInteger(limit) || limit < 1 || limit > data.deployment.subagent_concurrency)
    )
      return
    setSaving(true)
    setFeedback("")
    try {
      await requestApiJson("/gateway/v1/plugins/builtins/subagents", {
        method: "PUT",
        accessToken: token,
        body: { expected_revision: data.subagent.revision, max_concurrency: limit },
      })
      await reload()
      setFeedback(t("builtin.saved"))
    } catch (e) {
      setFeedback(normalizeAppError(e).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="space-y-2"
    >
      <label className="block">
        {t("builtin.personalLimit")}
        <Input
          type="number"
          min={1}
          max={data.deployment.subagent_concurrency}
          value={value}
          placeholder={String(data.deployment.subagent_concurrency)}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {t("builtin.next", { revision: data.subagent.revision })}
      </p>
      <Button disabled={saving} size="sm" type="submit">
        {t("common.save")}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => void reload()}>
        {t("common.refresh")}
      </Button>
      {feedback && <p role="status">{feedback}</p>}
    </form>
  )
}
export function BuiltinPluginsPage() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession(),
    { currentConversationId } = useConversationSession(),
    { workspaces } = useWorkspaceSession()
  const [space, setSpace] = useState(""),
    [environment, setEnvironment] = useState("")
  const resource = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["builtin-config", currentSessionId],
    load: useCallback(
      () => requestApiJson<Builtins>("/gateway/v1/plugins/builtins", { accessToken }),
      [accessToken],
    ),
  })
  const prefs = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["conversation-defaults", currentSessionId],
    load: useCallback(() => getConversationPreferences(accessToken!), [accessToken]),
  })
  const envs = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["sandbox-environments", currentSessionId, space || null],
    load: useCallback(
      () => listSandboxWorkspaceEnvironments(accessToken, space || null),
      [accessToken, space],
    ),
  })
  const capabilities = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["builtin-catalog", currentSessionId, currentConversationId, space, environment],
    load: useCallback(
      () =>
        listConversationCapabilityCatalog(
          accessToken!,
          currentConversationId,
          environment || null,
          space || null,
        ),
      [accessToken, currentConversationId, environment, space],
    ),
  })
  const d = resource.data?.deployment
  return (
    <main className="mx-auto w-full max-w-4xl p-5 md:p-10">
      <h1 className="mb-6 text-2xl font-semibold">{t("builtin.title")}</h1>
      <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
        {d && accessToken && resource.data && (
          <>
            <h2 className="mb-3 text-sm font-medium">{t("builtin.builtins")}</h2>
            <Card id="subagents" icon={<Boxes />}>
              <dl>
                <Field name="depth">{d.subagent_depth}</Field>
                <Field name="effectiveLimit">
                  {Math.min(
                    d.subagent_concurrency,
                    resource.data.subagent.max_concurrency ?? d.subagent_concurrency,
                  )}
                </Field>
                <Field name="inherit">{t("builtin.parentModel")}</Field>
                <Field name="wait">{d.subagent_wait_ms / 1000} s</Field>
              </dl>
              <LimitEditor
                token={accessToken}
                data={resource.data}
                key={currentSessionId + "-" + resource.data.subagent.revision}
                reload={resource.reload}
              />
            </Card>
            <Card id="web" icon={<Search />}>
              <dl>
                <Field name="search">
                  {d.search_enabled
                    ? d.search_providers.join(", ") || t("builtin.unavailable")
                    : t("builtin.unavailable")}
                </Field>
                <Field name="strategy">{d.search_strategy}</Field>
                <Field name="default">{d.default_search_provider || "—"}</Field>
                <Field name="fetch">web.fetch</Field>
              </dl>
              <small>{t("builtin.deployment")}</small>
            </Card>
            <Card id="loop" icon={<Activity />}>
              <dl>
                <Field name="parallel">{d.tool_parallel}</Field>
                <Field name="turns">{d.max_turns}</Field>
              </dl>
              <small>{t("builtin.deployment")}</small>
            </Card>
            <Card id="sandbox" icon={<TerminalSquare />}>
              <dl>
                <Field name="default">
                  {prefs.data?.defaults_json.sandbox?.environment_id || t("chat.composer.noSandbox")}
                </Field>
                <Field name="timeout">{d.command_timeout_seconds} s</Field>
                <Field name="yield">{d.terminal_yield_ms} ms</Field>
                <Field name="output">{d.terminal_output_bytes} B</Field>
              </dl>
              <label className="block">
                {t("builtin.location")}{" "}
                <select
                  className="rounded border p-1"
                  value={space}
                  onChange={(e) => {
                    setSpace(e.target.value)
                    setEnvironment("")
                  }}
                >
                  <option value="">{t("builtin.personalMachines")}</option>
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
              <DataState state={envs.state} error={envs.error} onRetry={envs.reload}>
                <select
                  aria-label={t("sessionPanel.lastEnvironment")}
                  className="rounded border p-1"
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                >
                  <option value="">{t("chat.composer.noSandbox")}</option>
                  {envs.data?.environments.map((e) => (
                    <option key={e.environment_id} value={e.environment_id}>
                      {envs.data?.providers.find((p) => p.provider_id === e.provider_id)?.display_name ||
                        e.environment_id}
                    </option>
                  ))}
                </select>
              </DataState>
              <details>
                <summary>{t("builtin.authorized")}</summary>
                <DataState
                  state={capabilities.state}
                  error={capabilities.error}
                  onRetry={capabilities.reload}
                >
                  <ul className="max-h-48 overflow-auto">
                    {capabilities.data?.items.map((item) => (
                      <li key={JSON.stringify(item.key)}>
                        {item.name} · {item.provider_name}
                      </li>
                    ))}
                  </ul>
                </DataState>
              </details>
            </Card>
          </>
        )}
      </DataState>
    </main>
  )
}

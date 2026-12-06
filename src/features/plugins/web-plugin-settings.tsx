import { useCallback, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronDown } from "lucide-react"

import { DataState, ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { createIdempotencyKey, requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"

const settingsPath = "/gateway/v1/plugins/builtins/web"
const searchLabels = {
  automatic: "builtin.webProviderAutomatic",
  deepseek_search_api: "DeepSeek Search API",
  searxng: "SearXNG",
  disabled: "builtin.webProviderDisabled",
} as const
const searchHelp = {
  automatic: "builtin.webSearchAutomaticHelp",
  deepseek_search_api: "builtin.deepSeekSearchCredential",
  searxng: "builtin.webSearchSearxngHelp",
  disabled: null,
} as const
const fetchLabels = {
  direct: "builtin.directHttp",
  deepseek_fetch_api: "DeepSeek Fetch API",
  disabled: "builtin.webProviderDisabled",
} as const
const fetchHelp = {
  direct: "builtin.webFetchDirectHelp",
  deepseek_fetch_api: "builtin.webFetchDeepSeekHelp",
  disabled: null,
} as const
const searchResultLimit = 20

type SearchProvider = keyof typeof searchLabels
type FetchProvider = keyof typeof fetchLabels

type Settings = {
  revision: number
  search_provider: SearchProvider
  fetch_provider: FetchProvider
  deepseek_search_max_results: number
  searxng_configured: boolean
  searxng_endpoint?: string
}

type Draft = {
  base: Settings
  searchProvider: SearchProvider
  fetchProvider: FetchProvider
  deepseekMaxResults: string
  endpoint: string
}

type Probe = { reachable: boolean; error: string | null; status_code: number | null }

export function WebPluginSettings({ token, session, admin }: {
  token: string
  session: string
  admin: boolean
}) {
  const { t } = useTranslation()
  const resource = useApiResource({
    cacheKey: ["web-plugin-settings", session, admin],
    load: useCallback(() => requestApiJson<Settings>(settingsPath, {
      accessToken: token, expectedSessionId: session,
    }), [session, token]),
  })
  const captureScope = useActionScope(`${session}:${admin}`)
  const pending = useRef(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<"save" | "test" | "reload" | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [revisionConflict, setRevisionConflict] = useState(false)
  const [probe, setProbe] = useState<Probe | null>(null)
  const [searxngExpanded, setSearxngExpanded] = useState(false)
  const { data } = resource
  const defaults = data ? {
    base: data,
    searchProvider: data.search_provider,
    fetchProvider: data.fetch_provider,
    deepseekMaxResults: String(data.deepseek_search_max_results),
    endpoint: data.searxng_endpoint ?? "",
  } : null
  const form = admin ? draft ?? defaults : defaults
  const conflict = revisionConflict || (draft !== null && defaults !== null && draft.base.revision !== defaults.base.revision)
  const endpoint = form?.endpoint.trim() ?? ""
  const searchChanged = form !== null && form.searchProvider !== form.base.search_provider
  const fetchChanged = form !== null && form.fetchProvider !== form.base.fetch_provider
  const searxngSelected = form?.searchProvider === "searxng"
  const automaticSearch = form?.searchProvider === "automatic"
  const endpointChanged = endpoint !== (form?.base.searxng_endpoint ?? "")
  const editingEndpoint = searxngSelected || automaticSearch || endpointChanged
  const missingAddress = searxngSelected && !endpoint && (endpointChanged || !form?.base.searxng_configured)
  const maxResults = Number(form?.deepseekMaxResults)
  const editingLimit = form?.searchProvider === "deepseek_search_api"
  const limitChanged = form !== null && editingLimit && maxResults !== form.base.deepseek_search_max_results
  const invalidLimit = editingLimit && (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > searchResultLimit)
  const changed = searchChanged || fetchChanged || limitChanged || endpointChanged
  const saveDisabled = !changed || conflict || busy !== null || invalidLimit || missingAddress
  const probeRedirected = probe?.status_code != null && probe.status_code >= 300 && probe.status_code < 400

  function edit(patch: Partial<Omit<Draft, "base">>) {
    if (!form || pending.current) return
    setDraft({ ...form, ...patch })
    if ("endpoint" in patch) setProbe(null)
    setError(null)
  }

  async function submit(action: "save" | "test" | "reload") {
    if (!admin || !form || pending.current) return
    if ((action === "save" && saveDisabled) || (action === "test" && !endpoint)) return
    const isCurrent = captureScope()
    const ownsSession = captureAuthSession(token, session)
    pending.current = true
    setBusy(action)
    setError(null)
    setProbe(null)
    try {
      if (action === "reload") {
        const refreshed = await resource.reload()
        if (isCurrent() && refreshed) {
          setRevisionConflict(false)
          setDraft(null)
        }
        return
      }
      const options = {
        accessToken: token,
        expectedSessionId: session,
        idempotencyKey: createIdempotencyKey(`web-plugin-${action}`),
      }
      if (action === "test") {
        const result = await requestApiJson<Probe>(`${settingsPath}/searxng/test`, {
          ...options, method: "POST", body: { endpoint },
        })
        if (isCurrent()) setProbe(result)
        return
      }
      const change = {
        plugin: "providers",
        fetch_provider: form.fetchProvider,
        ...(searchChanged ? { search_provider: form.searchProvider } : {}),
        ...(limitChanged ? { deepseek_search_max_results: maxResults } : {}),
        ...(endpointChanged ? { searxng_endpoint: endpoint } : {}),
      }
      const result = await requestApiJson<Settings>(settingsPath, {
        ...options, method: "PUT", body: { expected_revision: form.base.revision, change },
      })
      if (!isCurrent()) {
        if (ownsSession()) invalidateApiResourceCache(["web-plugin-settings", session, admin])
        return
      }
      resource.setData((previous) => previous && previous.revision > result.revision ? previous : result)
      setDraft(null)
      notify.success({ title: t("builtin.webSettingsSaved") })
    } catch (cause) {
      if (isCurrent()) {
        const failure = normalizeAppError(cause)
        if (action === "save" && failure.status === 409) setRevisionConflict(true)
        else setError(failure)
        if (action === "save" && endpointChanged) setSearxngExpanded(true)
      }
    } finally {
      pending.current = false
      if (isCurrent()) setBusy(null)
    }
  }

  return (
    <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
      {form && (admin ? (
        <FormSection>
          <form className="space-y-5" onSubmit={(event) => {
            event.preventDefault()
            void submit("save")
          }}>
            <ProviderSelect
              label={t("builtin.webSearchProvider")}
              value={form.searchProvider}
              options={searchLabels}
              description={searchHelp[form.searchProvider]}
              disabled={busy !== null}
              onChange={(searchProvider) => edit({ searchProvider })}
            />
            {editingLimit && (
              <FormField label={t("builtin.webSearchResultLimit")}
                description={t("builtin.webSearchResultLimitHelp", { max: searchResultLimit })}>
                <FormControl>
                  <Input type="number" name="search-result-limit" min={1} max={searchResultLimit} required
                    className="w-28 max-md:h-11" disabled={busy !== null}
                    value={form.deepseekMaxResults} onChange={(event) => edit({ deepseekMaxResults: event.target.value })} />
                </FormControl>
              </FormField>
            )}
            {editingEndpoint && (
              <Collapsible open={!automaticSearch || searxngExpanded} onOpenChange={setSearxngExpanded}>
                {automaticSearch && (
                  <CollapsibleTrigger asChild>
                    <Button type="button" variant="outline" className="group max-md:min-h-11" disabled={busy !== null}>
                      <ChevronDown className="motion-safe:transition-transform group-data-[state=open]:rotate-180" />
                      {t("builtin.searxngSettings")}
                    </Button>
                  </CollapsibleTrigger>
                )}
                <CollapsibleContent className={automaticSearch ? "pt-3" : undefined}>
                  <div className="space-y-3">
                    <FormField label={t("builtin.searxngAddress")}
                      description={t(form.base.searxng_configured && !form.base.searxng_endpoint
                        ? "builtin.searxngDeploymentAddress" : "builtin.searxngAddressHelp")}
                      error={missingAddress ? t("builtin.searxngAddressRequired") : undefined}>
                      <FormControl>
                        <Input type="url" name="searxng-address" autoComplete="off" spellCheck={false} maxLength={2048} className="max-md:h-11"
                          placeholder="http://127.0.0.1:18080" disabled={busy !== null}
                          value={form.endpoint} onChange={(event) => edit({ endpoint: event.target.value })} />
                      </FormControl>
                    </FormField>
                    <Button type="button" variant="outline" className="max-md:min-h-11" disabled={!endpoint || busy !== null}
                      onClick={() => void submit("test")}>
                      {t(busy === "test" ? "builtin.testingConnection" : "builtin.testConnection")}
                    </Button>
                    {probe && (
                      <p role="status" className={probe.reachable ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
                        {probe.reachable ? t("builtin.searxngConnected")
                          : probe.error === "timeout" ? t("builtin.searxngTimeout")
                          : probeRedirected ? t("builtin.searxngRedirected")
                          : probe.status_code === 403 || probe.error === "invalid_response" ? t("builtin.searxngJsonRequired")
                          : t("builtin.searxngConnectionFailed")}
                      </p>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
            <ProviderSelect
              label={t("builtin.webFetchProvider")}
              value={form.fetchProvider}
              options={fetchLabels}
              description={fetchHelp[form.fetchProvider]}
              disabled={busy !== null}
              onChange={(fetchProvider) => edit({ fetchProvider })}
            />
            <ErrorState error={error} />
            {conflict && (
              <ErrorState error={t("builtin.limitConflict")} retryDisabled={busy !== null}
                onRetry={() => void submit("reload")} />
            )}
            <Button type="submit" className="max-md:min-h-11" disabled={saveDisabled}>
              {t("common.save")}
            </Button>
          </form>
        </FormSection>
      ) : (
        <dl className="grid gap-4 @min-[20rem]/app-page:grid-cols-2">
          <div className="space-y-1">
            <dt className="text-sm text-muted-foreground">{t("builtin.webSearchProvider")}</dt>
            <dd className="text-sm">{t(searchLabels[form.searchProvider])}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-sm text-muted-foreground">{t("builtin.webFetchProvider")}</dt>
            <dd className="text-sm">{t(fetchLabels[form.fetchProvider])}</dd>
          </div>
        </dl>
      ))}
    </DataState>
  )
}

function ProviderSelect<Provider extends string>({
  label, value, options, description, disabled, onChange,
}: {
  label: string
  value: Provider
  options: Record<Provider, string>
  description: string | null
  disabled: boolean
  onChange: (provider: Provider) => void
}) {
  const { t } = useTranslation()
  return (
    <FormField label={label} description={description ? t(description) : undefined}>
      <Select value={value} disabled={disabled} onValueChange={(provider) => onChange(provider as Provider)}>
        <FormControl>
          <SelectTrigger className="w-full bg-background data-[size=default]:h-10 max-md:data-[size=default]:h-11">
            <SelectValue />
          </SelectTrigger>
        </FormControl>
        <SelectContent position="popper" align="start">
          {(Object.keys(options) as Provider[]).map((provider) => (
            <SelectItem key={provider} value={provider} className="min-h-9 max-md:min-h-11">
              {t(options[provider])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  )
}

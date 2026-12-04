import { useCallback, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { DataState, ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { createIdempotencyKey, requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"

const settingsPath = "/gateway/v1/plugins/builtins/web"

type Settings = {
  revision: number
  deepseek_enabled: boolean
  searxng_enabled: boolean
  fetch_enabled: boolean
  searxng_endpoint?: string
}

type Draft = {
  base: Settings
  enabled: boolean
  fetch: boolean
  endpoint: string
}

type Probe = { reachable: boolean; error: string | null; status_code: number | null }

export function WebPluginSettings({ plugin, token, session, admin }: {
  plugin: "official" | "searxng"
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
  const captureScope = useActionScope(`${session}:${plugin}:${admin}`)
  const pending = useRef(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<"save" | "test" | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [probe, setProbe] = useState<Probe | null>(null)
  const searxng = plugin === "searxng"
  const { data } = resource
  const defaults = data ? {
    base: data,
    enabled: searxng ? data.searxng_enabled : data.deepseek_enabled,
    fetch: data.fetch_enabled,
    endpoint: data.searxng_endpoint ?? "",
  } : null
  const form = admin ? draft ?? defaults : defaults
  const conflict = draft !== null && defaults !== null && draft.base.revision !== defaults.base.revision
  const endpoint = form?.endpoint.trim() ?? ""
  const enabledChanged = form !== null
    && form.enabled !== (searxng ? form.base.searxng_enabled : form.base.deepseek_enabled)
  const changed = form !== null && (
    enabledChanged || (searxng ? endpoint !== (form.base.searxng_endpoint ?? "") : form.fetch !== form.base.fetch_enabled)
  )
  const controlLabel = t(searxng ? "builtin.enableSearxng" : "builtin.enableDeepSeekSearch")

  function edit(patch: Partial<Omit<Draft, "base">>) {
    if (!form || pending.current) return
    setDraft({ ...form, ...patch })
    if ("endpoint" in patch) setProbe(null)
    if (error?.status !== 409) setError(null)
  }

  async function submit(action: "save" | "test") {
    if (!admin || !form || pending.current) return
    const isCurrent = captureScope()
    const ownsSession = captureAuthSession(token, session)
    pending.current = true
    setBusy(action)
    setError(null)
    setProbe(null)
    const options = {
      accessToken: token,
      expectedSessionId: session,
      idempotencyKey: createIdempotencyKey(`web-plugin-${action}`),
    }
    try {
      if (action === "test") {
        const result = await requestApiJson<Probe>(`${settingsPath}/searxng/test`, {
          ...options, method: "POST", body: { endpoint },
        })
        if (isCurrent()) setProbe(result)
        return
      }
      const enabled = enabledChanged ? form.enabled : undefined
      const change = searxng
        ? { plugin, enabled, endpoint }
        : { plugin, enabled, fetch_enabled: form.fetch }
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
      if (isCurrent()) setError(normalizeAppError(cause))
    } finally {
      pending.current = false
      if (isCurrent()) setBusy(null)
    }
  }

  async function reloadSettings() {
    const isCurrent = captureScope()
    const refreshed = await resource.reload()
    if (isCurrent() && refreshed) {
      setError(null)
      setDraft(null)
      setProbe(null)
    }
  }

  return (
    <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
      {form && (admin ? (
        <FormSection>
          <form className="space-y-5" onSubmit={(event) => {
            event.preventDefault()
            if (changed && !conflict && error?.status !== 409 && (!searxng || !form.enabled || endpoint)) {
              void submit("save")
            }
          }}>
            <FormField label={controlLabel} description={searxng ? undefined : t("builtin.deepSeekSearchCredential")}>
              <FormControl>
                <Switch checked={form.enabled} disabled={busy !== null} onCheckedChange={(enabled) => edit({ enabled })} />
              </FormControl>
            </FormField>
            {searxng ? (
              <FormField label={t("builtin.searxngAddress")} description={t("builtin.searxngAddressHelp")}>
                <FormControl>
                  <Input type="url" name="searxng-address" autoComplete="off" spellCheck={false} maxLength={2048} className="max-md:h-11"
                    placeholder="http://127.0.0.1:18080" disabled={busy !== null}
                    value={form.endpoint} onChange={(event) => edit({ endpoint: event.target.value })} />
                </FormControl>
              </FormField>
            ) : (
              <FormField label={t("builtin.directHttp")}>
                <FormControl>
                  <Switch checked={form.fetch} disabled={busy !== null} onCheckedChange={(fetch) => edit({ fetch })} />
                </FormControl>
              </FormField>
            )}
            {enabledChanged && form.enabled && (searxng ? form.base.deepseek_enabled : form.base.searxng_enabled) && (
              <p className="text-sm text-muted-foreground">
                {t("builtin.searchProviderSwitch", { provider: searxng ? "SearXNG" : "DeepSeek Search API" })}
              </p>
            )}
            {probe && (
              <p role="status" className={probe.reachable ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
                {probe.reachable ? t("builtin.searxngConnected")
                  : probe.error === "timeout" ? t("builtin.searxngTimeout")
                  : probe.status_code === 403 || probe.error === "invalid_response" ? t("builtin.searxngJsonRequired")
                  : t("builtin.searxngConnectionFailed")}
              </p>
            )}
            <ErrorState
              error={conflict || error?.status === 409 ? t("builtin.limitConflict") : error}
              onRetry={conflict || error?.status === 409 ? reloadSettings : undefined}
            />
            <div className="flex flex-wrap gap-2">
              {searxng && (
                <Button type="button" variant="outline" className="max-md:min-h-11" disabled={!endpoint || busy !== null}
                  onClick={() => void submit("test")}>
                  {t(busy === "test" ? "builtin.testingConnection" : "builtin.testConnection")}
                </Button>
              )}
              <Button type="submit" className="max-md:min-h-11"
                disabled={!changed || conflict || error?.status === 409 || busy !== null || (searxng && form.enabled && !endpoint)}>
                {t("common.save")}
              </Button>
            </div>
          </form>
        </FormSection>
      ) : (
        <dl className="grid gap-4 @min-[20rem]/app-page:grid-cols-2">
          <div className="space-y-1">
            <dt className="text-sm text-muted-foreground">{searxng ? "SearXNG" : "DeepSeek Search API"}</dt>
            <dd className="text-sm">{t(form.enabled ? "builtin.enabled" : "builtin.disabled")}</dd>
          </div>
          {!searxng && (
            <div className="space-y-1">
              <dt className="text-sm text-muted-foreground">{t("builtin.fetch")}</dt>
              <dd className="text-sm">{t(form.fetch ? "builtin.directHttp" : "builtin.disabled")}</dd>
            </div>
          )}
        </dl>
      ))}
    </DataState>
  )
}

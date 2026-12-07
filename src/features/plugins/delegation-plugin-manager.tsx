import { useEffect, useRef, useState, type RefObject } from "react"
import { Boxes } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter, ErrorState, FormField } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import {
  changeDelegationPlugin,
  inspectDelegationRelease,
  installDelegationPlugin,
  type DelegationPluginInstallation,
  type DelegationPluginList,
  type DelegationPluginRelease,
  type DelegationPluginTarget,
} from "./delegation-plugin-api"

const errorLabels = {
  plugin_invalid_release_url: "delegationPlugins.invalidUrl",
  plugin_invalid_release_package: "delegationPlugins.invalidPackage",
  plugin_release_unavailable: "delegationPlugins.releaseUnavailable",
  plugin_release_connection_failed: "delegationPlugins.connectionFailed",
  plugin_release_connection_timeout: "delegationPlugins.connectionTimeout",
  plugin_release_check_timeout: "delegationPlugins.checkTimeout",
  plugin_release_download_timeout: "delegationPlugins.downloadTimeout",
  plugin_release_download_unavailable: "delegationPlugins.downloadUnavailable",
  plugin_release_not_found: "delegationPlugins.releaseNotFound",
  plugin_release_rate_limited: "delegationPlugins.releaseRateLimited",
  plugin_release_proxy_invalid: "delegationPlugins.proxyInvalid",
  plugin_release_proxy_url_invalid: "delegationPlugins.proxyUrlInvalid",
  plugin_release_proxy_forbidden: "delegationPlugins.proxyForbidden",
  plugin_release_busy: "delegationPlugins.releaseBusy",
  plugin_release_changed: "delegationPlugins.releaseChanged",
  plugin_target_unavailable: "delegationPlugins.targetUnavailable",
  plugin_install_conflict: "delegationPlugins.conflict",
  plugin_management_unavailable: "delegationPlugins.gatewayUnavailable",
} as const

function errorKey(error: AppError) {
  const code = error.message
  if (Object.hasOwn(errorLabels, code)) return errorLabels[code as keyof typeof errorLabels]
  return error.status === 404 || error.status === 405 ? "delegationPlugins.gatewayUnavailable" : null
}

type ManagerProps = {
  token: string
  session: string
  canConfigureProxy: boolean
  onProxyPermissionDenied: () => void
  data: DelegationPluginList | null
  error: AppError | null
  loading: boolean
  installerOpen: boolean
  addButton: RefObject<HTMLButtonElement | null>
  closeInstaller: () => void
  reload: () => Promise<unknown>
  onChanged: (installation: DelegationPluginInstallation) => void
}

export function DelegationPluginManager(props: ManagerProps) {
  const { t } = useTranslation()
  const { token, session, data, error, reload, loading, onChanged } = props
  const targets = data?.targets ?? []
  const plugins = data?.plugins ?? []
  const [working, setWorking] = useState<string | null>(null)
  const [proxyPermissionDenied, setProxyPermissionDenied] = useState(false)
  const activeWrite = useRef(false)
  const captureScope = useActionScope(session)
  const pending = plugins.some((plugin) => plugin.state === "installing" || plugin.state === "removing")
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => void reload(), 3000)
    return () => window.clearInterval(timer)
  }, [pending, reload])

  async function change(
    plugin: DelegationPluginInstallation,
    action: "enable" | "disable" | "remove",
    button: HTMLElement,
  ) {
    if (activeWrite.current) return
    activeWrite.current = true
    const isCurrent = captureScope()
    const ownsSession = captureAuthSession(token, session)
    try {
      if (action === "remove") {
        const approved = await confirm({
          title: t("delegationPlugins.removeTitle", { name: plugin.manifest_json.display_name }),
          description: t("delegationPlugins.removeDescription"),
          confirmLabel: t("delegationPlugins.remove"),
          variant: "destructive",
          returnFocusTo: button,
          returnFocusAfterConfirmTo: props.addButton.current ?? undefined,
        })
        if (!approved || !ownsSession() || !isCurrent()) return
      }
      setWorking(installationKey(plugin))
      const result = await changeDelegationPlugin(token, plugin, action)
      if (!ownsSession()) return
      if (isCurrent()) onChanged(result)
      else invalidateApiResourceCache(["delegation-plugins", session])
    } catch (caught) {
      if (!isCurrent() || !ownsSession()) return
      const error = normalizeAppError(caught)
      const key = errorKey(error)
      notify.error({ title: key ? t(key) : error.message })
      if (error.status === 409) void reload()
    } finally {
      activeWrite.current = false
      if (isCurrent()) setWorking(null)
    }
  }

  const listErrorKey = error && errorKey(error)
  return (
    <>
      {plugins.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">{t("delegationPlugins.installed")}</h2>
          <ErrorState error={listErrorKey ? t(listErrorKey) : error} onRetry={reload} />
          <ul className="space-y-2">
            {plugins.map((plugin) => {
              const target = targets.find((item) => item.provider_id === plugin.provider_id)
              const key = installationKey(plugin)
              const status = plugin.state === "installed" ? (plugin.enabled ? "enabled" : "disabled") : plugin.state
              const missing = status === "enabled" && target?.online && plugin.installed_on_sandbox === false
              const failure = missing || status === "install_failed" || status === "remove_failed"
              return (
                <li key={key} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-border px-3 py-3 md:flex-nowrap">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                    <Boxes aria-hidden="true" className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1 basis-28 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-sm font-medium wrap-anywhere">{plugin.manifest_json.display_name}</span>
                      <span className="text-xs text-muted-foreground">v{plugin.manifest_json.package.version}</span>
                    </div>
                    <p className="text-xs wrap-anywhere text-muted-foreground">
                      {target?.display_name ?? t("delegationPlugins.personalSandbox")}
                      {target?.online ? "" : ` · ${t("delegationPlugins.offline")}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span role="status" className={failure ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                      {t(missing ? "delegationPlugins.state.missing" : `delegationPlugins.state.${status}`)}
                    </span>
                    {plugin.state === "installed" && (
                      <Button variant="outline" size="sm" disabled={working === key} className="max-md:min-h-11"
                        onClick={(event) => void change(plugin, plugin.enabled ? "disable" : "enable", event.currentTarget)}>
                        {t(plugin.enabled ? "delegationPlugins.disable" : "delegationPlugins.enable")}
                      </Button>
                    )}
                    {plugin.state !== "removing" && (
                      <Button variant="ghost" size="sm" disabled={working === key} className="text-destructive max-md:min-h-11"
                        onClick={(event) => void change(plugin, "remove", event.currentTarget)}>
                        {t("delegationPlugins.remove")}
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {props.installerOpen && (
        <AddPluginDialog
          key={props.canConfigureProxy || proxyPermissionDenied ? "admin" : "user"}
          token={token}
          session={session}
          canConfigureProxy={props.canConfigureProxy && !proxyPermissionDenied}
          onProxyPermissionDenied={() => {
            setProxyPermissionDenied(true)
            props.onProxyPermissionDenied()
          }}
          targets={targets}
          listError={error}
          loading={loading}
          addButton={props.addButton}
          close={props.closeInstaller}
          reload={reload}
          onInstalled={onChanged}
        />
      )}
    </>
  )
}

function installationKey(plugin: DelegationPluginInstallation) {
  return `${plugin.provider_id}:${plugin.plugin_id}`
}

function AddPluginDialog({
  token, session, canConfigureProxy, onProxyPermissionDenied,
  targets, listError, loading, addButton, close, reload, onInstalled,
}: {
  token: string
  session: string
  canConfigureProxy: boolean
  onProxyPermissionDenied: () => void
  targets: DelegationPluginTarget[]
  listError: AppError | null
  loading: boolean
  addButton: ManagerProps["addButton"]
  close: () => void
  reload: ManagerProps["reload"]
  onInstalled: ManagerProps["onChanged"]
}) {
  const { t } = useTranslation()
  const [source, setSource] = useState("")
  const [proxyUrl, setProxyUrl] = useState("")
  const [preview, setPreview] = useState<DelegationPluginRelease | null>(null)
  const [selection, setSelection] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const pending = useRef(false)
  const captureScope = useActionScope(session)
  const eligibleTargets = targets.filter((target) => target.online && target.supported)
  const defaultTarget = eligibleTargets.length === 1 ? eligibleTargets[0].provider_id : ""
  const providerId = selection
  const selectedTarget = eligibleTargets.find((target) => target.provider_id === providerId)
  const requestError = error ?? listError
  const key = requestError && errorKey(requestError)

  async function submit() {
    if (pending.current || !source.trim() || (preview && !selectedTarget)) return
    const isCurrent = captureScope()
    const ownsSession = captureAuthSession(token, session)
    const proxy = canConfigureProxy ? proxyUrl.trim() || undefined : undefined
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      if (!preview) {
        const release = await inspectDelegationRelease(token, source.trim(), proxy)
        if (isCurrent() && ownsSession()) {
          setPreview(release)
          setSelection(defaultTarget)
        }
        return
      }
      const installed = await installDelegationPlugin(token, providerId, preview, proxy)
      if (!ownsSession()) return
      if (isCurrent()) {
        onInstalled(installed)
        notify.success({ title: t("delegationPlugins.installRequested") })
        close()
      } else {
        invalidateApiResourceCache(["delegation-plugins", session])
      }
    } catch (caught) {
      if (!ownsSession() || !isCurrent()) return
      const failure = normalizeAppError(caught)
      setError(failure)
      if (failure.message === "plugin_release_proxy_forbidden") {
        setProxyUrl("")
        setPreview(null)
        onProxyPermissionDenied()
      } else if (failure.message === "plugin_release_changed" || failure.message === "plugin_release_not_found") {
        setPreview(null)
      }
      if (failure.status === 409) void reload()
    } finally {
      pending.current = false
      if (isCurrent()) setBusy(false)
    }
  }

  return (
    <AppDialog open title={t("delegationPlugins.add")} maxWidth="lg"
      description={t("delegationPlugins.addDescription")}
      onOpenChange={(open) => { if (!open) close() }}
      onCloseAutoFocus={(event) => {
        if (addButton.current?.isConnected) {
          event.preventDefault()
          addButton.current.focus({ preventScroll: true })
        }
      }}
      footer={
        <AppDialogFooter>
          <Button variant="outline" className="max-md:min-h-11" onClick={close}>
            {t(busy ? "common.close" : "common.cancel")}
          </Button>
          <Button type="submit" form="add-delegation-plugin" className="max-md:min-h-11"
            disabled={busy || !source.trim() || Boolean(preview && !selectedTarget)}>
            {t(preview ? (busy ? "delegationPlugins.installing" : "delegationPlugins.install") :
              (busy ? "delegationPlugins.inspecting" : "delegationPlugins.inspect"))}
          </Button>
        </AppDialogFooter>
      }
    >
      <form id="add-delegation-plugin" className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <FormField label={t("delegationPlugins.link")}>
          <FormControl>
            <Input type="url" inputMode="url" placeholder="https://github.com/owner/repository" maxLength={512}
              autoComplete="off" spellCheck={false} disabled={busy} value={source}
              onChange={(event) => { setSource(event.target.value); setPreview(null); setError(null) }} />
          </FormControl>
        </FormField>
        {canConfigureProxy && (
          <FormField label={t("delegationPlugins.downloadProxy")} description={t("delegationPlugins.downloadProxyHint")}>
            <FormControl>
              <Input type="url" inputMode="url" placeholder="http://proxy.example:3128" maxLength={2048}
                autoComplete="off" spellCheck={false} disabled={busy} value={proxyUrl}
                onChange={(event) => { setProxyUrl(event.target.value); setPreview(null); setError(null) }} />
            </FormControl>
          </FormField>
        )}
        {preview && (
          <>
            <div className="space-y-1 rounded-lg border border-border bg-muted/30 px-3 py-3">
              <p className="text-sm font-medium wrap-anywhere">{preview.manifest.display_name} · v{preview.manifest.package.version}</p>
              <p className="text-xs wrap-anywhere text-muted-foreground">{preview.release_url}</p>
              <p className="text-sm wrap-anywhere text-muted-foreground">{preview.manifest.description}</p>
            </div>
            <FormField label={t("delegationPlugins.personalSandbox")} description={t("delegationPlugins.executionNotice")}>
              <FormControl>
                <select value={selectedTarget?.provider_id ?? ""} onChange={(event) => setSelection(event.target.value)} disabled={busy}
                  className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-base focus-visible:outline-2 focus-visible:outline-ring max-md:h-11 md:text-sm">
                  <option value="">{t("delegationPlugins.chooseSandbox")}</option>
                  {eligibleTargets.map((target) => <option key={target.provider_id} value={target.provider_id}>{target.display_name}</option>)}
                </select>
              </FormControl>
            </FormField>
            {!loading && eligibleTargets.length === 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>{t("delegationPlugins.noSandbox")}</span>
                <Button variant="outline" size="sm" type="button" onClick={() => void reload()}>{t("common.refresh")}</Button>
              </div>
            )}
          </>
        )}
        <ErrorState error={key ? t(key) : requestError} />
      </form>
    </AppDialog>
  )
}

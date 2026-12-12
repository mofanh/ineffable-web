import { useEffect, useRef, useState, type RefObject } from "react"
import { Boxes } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter, ErrorState, FormField } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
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
import { MachineFacts, PluginFacts, type PluginFilter } from "./plugin-details"
import { PluginCatalogRow } from "./plugin-catalog-row"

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

type Maintenance = { plugin: DelegationPluginInstallation; mode: "repair" | "update"; trigger: HTMLElement }

type ManagerProps = {
  matches: PluginFilter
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
  const [maintenance, setMaintenance] = useState<Maintenance>()
  const [working, setWorking] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string>()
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
    button?: HTMLElement,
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
      if (isCurrent()) {
        if (action === "remove") setExpanded(undefined)
        onChanged(result)
      }
      else invalidateApiResourceCache(["delegation-plugins", session])
    } catch (caught) {
      if (!ownsSession()) return
      invalidateApiResourceCache(["delegation-plugins", session])
      if (!isCurrent()) return
      const error = normalizeAppError(caught)
      const key = errorKey(error)
      notify.error({ title: key ? t(key) : error.message })
    } finally {
      activeWrite.current = false
      if (isCurrent()) setWorking(null)
    }
  }

  const listErrorKey = error && errorKey(error)
  return (
    <>
      {error && <li><ErrorState error={listErrorKey ? t(listErrorKey) : error} onRetry={reload} /></li>}
      {plugins.map((plugin) => {
        const target = targets.find((item) => item.provider_id === plugin.provider_id)
        const key = installationKey(plugin)
        const title = plugin.manifest_json.display_name
        const targetName = target?.display_name ?? t("delegationPlugins.personalSandbox")
        const location = target?.online ? targetName : `${targetName} · ${t("delegationPlugins.offline")}`
        const installed = plugin.state === "installed"
        const missing = installed && target?.online && plugin.installed_on_sandbox === false
        const failure = missing || plugin.state === "install_failed" || plugin.state === "remove_failed"
        if (!props.matches("installed", title, targetName, plugin.plugin_id, plugin.manifest_json.tool_name, plugin.manifest_json.description)) return null
        const open = expanded === key
        const mutable = installed || plugin.state === "install_failed"

        return <PluginCatalogRow key={key} data-delegation-plugin={key} title={title}
          version={`v${plugin.manifest_json.package.version}`} icon={<Boxes className="text-indigo-600 dark:text-indigo-400" />}
          description={location}
          status={installed && !missing && plugin.update_failed ? <span className="text-destructive">{t("pluginHub.restored")}</span> : (!installed || missing) && <span className={failure ? "text-destructive" : undefined}>
              {t(missing ? "delegationPlugins.state.missing" : `delegationPlugins.state.${plugin.state}`)}
            </span>}
          action={<Switch aria-label={title} aria-description={location} checked={plugin.enabled} disabled={!installed || working !== null}
            onCheckedChange={(checked) => void change(plugin, checked ? "enable" : "disable")} />}
          disclosure={plugin.state === "removing" ? undefined : { open, toggle: () => setExpanded(open ? undefined : key), content:
            <>
            <MachineFacts plugin={plugin} target={target} session={session} token={token} />
            <div className="flex flex-wrap gap-2">
              {(mutable || plugin.state === "remove_failed") && (["update", "repair"] as const).map(mode =>
                mode === "update" && !mutable ? null :
                <Button type="button" variant="outline" size="sm" key={mode}
                  disabled={working !== null || !target?.online || !target.supported}
                  onClick={event => setMaintenance({ plugin, mode, trigger: event.currentTarget })}>
                  {t(mode === "update" ? "pluginHub.checkUpdate" : "pluginHub.repair")}
                </Button>)}
            <Button variant="ghost" size="sm" disabled={working !== null || plugin.state === "installing"} className="text-destructive max-md:min-h-11"
              onClick={(event) => void change(plugin, "remove", event.currentTarget)}>
              {t("delegationPlugins.remove")}
            </Button>
            </div></>,
          }} />
      })}
      {(props.installerOpen || maintenance) && (
        <AddPluginDialog
          key={props.canConfigureProxy || proxyPermissionDenied ? "admin" : "user"}
          token={token}
          session={session}
          canConfigureProxy={props.canConfigureProxy && !proxyPermissionDenied}
          onProxyPermissionDenied={() => {
            setProxyPermissionDenied(true)
            props.onProxyPermissionDenied()
          }}
          maintenance={maintenance}
          plugins={plugins}
          targets={targets}
          listError={error}
          loading={loading}
          addButton={props.addButton}
          close={() => { setMaintenance(undefined); props.closeInstaller() }}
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
  maintenance, plugins, targets, listError, loading, addButton, close, reload, onInstalled,
}: {
  token: string
  session: string
  canConfigureProxy: boolean
  onProxyPermissionDenied: () => void
  maintenance?: Maintenance
  plugins: DelegationPluginInstallation[]
  targets: DelegationPluginTarget[]
  listError: AppError | null
  loading: boolean
  addButton: ManagerProps["addButton"]
  close: () => void
  reload: ManagerProps["reload"]
  onInstalled: ManagerProps["onChanged"]
}) {
  const { t } = useTranslation()
  const original = maintenance?.plugin
  const [source, setSource] = useState(maintenance?.mode === "update"
    ? original?.release_url.split("/releases/tag/")[0] ?? "" : original?.release_url ?? "")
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
  const plan = preview?.installations?.find(item => item.provider_id === providerId)
  const existing = plugins.find(item => item.provider_id === providerId && item.plugin_id === preview?.manifest.package.id)
  const blocked = !preview || !providerId ? null
    : !preview.installations || plan?.revision !== existing?.revision ||
      (original && (original.plugin_id !== preview.manifest.package.id || !plan || original.provider_id !== providerId))
      ? "delegationPlugins.conflict"
    : plan?.action === "different_source" ? "pluginHub.differentSource"
    : plan?.action === "not_newer" ? "pluginHub.machineOrder"
    : plan?.action === "unknown_version" ? "pluginHub.tag"
    : plan?.action === "busy" ? "delegationPlugins.conflict"
    : maintenance?.mode === "update" && plan?.action === "repair" ? "pluginHub.current"
    : maintenance?.mode === "repair" && plan?.action !== "repair" ? "delegationPlugins.releaseChanged"
    : null
  const installLabel = plan?.action === "repair" ? "pluginHub.repair"
    : plan?.action === "update" ? "pluginHub.update" : "delegationPlugins.install"
  const requestError = error ?? listError
  const key = requestError && errorKey(requestError)

  async function submit() {
    if (blocked || pending.current || !source.trim() || (preview && !selectedTarget)) return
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
          const currentPlan = release.installations?.find(row => row.provider_id === original?.provider_id)
          if (original && currentPlan?.revision !== original.revision) void reload()
          setPreview(release)
          setSelection(original?.provider_id ?? defaultTarget)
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
      if (!ownsSession()) return
      const failure = normalizeAppError(caught)
      if (preview || failure.status === 409) invalidateApiResourceCache(["delegation-plugins", session])
      if (!isCurrent()) return
      setError(failure)
      if (failure.message === "plugin_release_proxy_forbidden") {
        setProxyUrl("")
        setPreview(null)
        onProxyPermissionDenied()
      } else if (failure.status === 409 || failure.message === "plugin_release_changed" || failure.message === "plugin_release_not_found") {
        setPreview(null)
      }
    } finally {
      pending.current = false
      if (isCurrent()) setBusy(false)
    }
  }

  return (
    <AppDialog open title={t(!maintenance ? "delegationPlugins.add" : maintenance.mode === "update" ? "pluginHub.checkUpdate" : "pluginHub.repair")} maxWidth="lg"
      description={t("delegationPlugins.addDescription")}
      onOpenChange={(open) => { if (!open) close() }}
      onCloseAutoFocus={(event) => {
        const trigger = maintenance?.trigger ?? addButton.current
        if (trigger?.isConnected) {
          event.preventDefault()
          trigger.focus({ preventScroll: true })
        }
      }}
      footer={
        <AppDialogFooter>
          <Button variant="outline" className="max-md:min-h-11" onClick={close}>
            {t(busy ? "common.close" : "common.cancel")}
          </Button>
          <Button type="submit" form="add-delegation-plugin" className="max-md:min-h-11"
            disabled={busy || !!blocked || !source.trim() || Boolean(preview && !selectedTarget)}>
            {t(preview ? (busy ? "delegationPlugins.installing" : installLabel) :
              (busy ? "delegationPlugins.inspecting" : "delegationPlugins.inspect"))}
          </Button>
        </AppDialogFooter>
      }
    >
      <form id="add-delegation-plugin" className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <FormField label={t("delegationPlugins.link")}>
          <FormControl>
            <Input type="url" inputMode="url" placeholder="https://github.com/owner/repository" maxLength={512}
              autoComplete="off" spellCheck={false} disabled={busy} readOnly={maintenance?.mode === "repair"} value={source}
              onChange={(event) => { setSource(event.target.value); setPreview(null); setError(null) }} />
          </FormControl>
        </FormField>
        {!preview && !maintenance && <details className="text-xs leading-5 text-muted-foreground">
          <summary className="cursor-pointer text-foreground">{t("pluginHub.requirements")}</summary>
          <p className="mt-1 wrap-anywhere">{t("pluginHub.assets")}</p>
          <p>{t("delegationPlugins.executionNotice")}</p>
        </details>}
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
                <select value={selectedTarget?.provider_id ?? ""} onChange={(event) => setSelection(event.target.value)} disabled={busy || !!original}
                  className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-base focus-visible:outline-2 focus-visible:outline-ring max-md:h-11 md:text-sm">
                  <option value="">{t("delegationPlugins.chooseSandbox")}</option>
                  {eligibleTargets.map((target) => <option key={target.provider_id} value={target.provider_id}>{target.display_name}</option>)}
                </select>
              </FormControl>
            </FormField>
            <PluginFacts rows={[
              [t("pluginHub.identity"), preview.manifest.package.id + " · " + preview.manifest.tool_name],
              [t("pluginHub.runner"), preview.manifest.package.digest],
              ...(existing ? [[t("pluginHub.version"), existing.manifest_json.package.version + " → " + preview.manifest.package.version],
                [t("pluginHub.account"), t(existing.enabled ? "pluginHub.keepOn" : "pluginHub.keepOff")]] as [string, string][] : []),
            ]} />
            {blocked && <div className="flex flex-wrap items-center gap-2 text-sm">
              <p role="status" className="min-w-0 flex-1 basis-48">{t(blocked)}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => { setPreview(null); void reload() }}>
                {t("pluginHub.checkAgain")}
              </Button>
            </div>}
            {original && !selectedTarget && <p role="alert">{t("delegationPlugins.targetUnavailable")}</p>}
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

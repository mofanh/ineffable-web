import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Copy, ExternalLink } from "lucide-react"
import { AppDialog, AppDialogFooter, ErrorState, FormField, Notice, StatusBadge } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { AppError } from "@/lib/app/api-errors"
import { canBindOwner, isSocket, isStream, isWebhook } from "./adapters"
import { bindOwner, checkConnection, connectionDetails, updateConnection,
  type ChannelConnection, type ChannelSession, type OwnerBinding, type ReadinessIssue } from "./api"
import { ConnectionEndpoint } from "./connection-endpoint"
import { runtimeDraft } from "./connection-fields"
import { normalizeChannelError } from "./errors"
import { platformUrl } from "./provision"

const issueCodes = ["credentials", "unpublished", "review", "scopes", "events", "callbacks", "unreadable", "unavailable"]

function Readiness({ platform, issues }: { platform: string; issues: ReadinessIssue[] }) {
  const { t } = useTranslation()
  if (!issues.length) return <p className="text-sm" role="status">{t("bots.checked")}</p>
  return <Notice tone="warning">
    <p className="font-medium">{t("bots.issues")}</p>
    <ul className="mt-1 list-disc space-y-1 ps-4">
      {issues.map(({ code, items, url }, index) => {
        const link = platformUrl(platform, url)
        return <li key={index} className="wrap-anywhere">
          {t(`bots.issuesList.${issueCodes.includes(code) ? code : "unreadable"}`)}
          {items?.length > 0 && <span className="block">{items.join(", ")}</span>}
          {link && <a className="ms-1 inline-flex items-center gap-1 underline" href={link} target="_blank" rel="noopener noreferrer">
            {t("bots.resolve")}<ExternalLink className="size-3" aria-hidden />
          </a>}
        </li>
      })}
    </ul>
  </Notice>
}

export function BotSetupDialog({ session, row, token, platformSetup, close, refresh, changed, edit, error }: {
  session: ChannelSession
  row: ChannelConnection
  platformSetup: boolean
  token?: string
  close: () => void
  refresh: () => Promise<ChannelConnection[] | null>
  changed: (next: ChannelConnection) => void
  edit: () => void
  error: AppError | null
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, expectedSessionId } = session
  const { id, credential_version, package_revision, owner_external_id: owner } = row
  const socket = isSocket(row)
  const webhook = isWebhook(row)
  const allowed = !!owner && row.allowed_private_ids.includes(owner)
  const online = webhook ? !!row.webhook_verified_at : row.connected
  const test = row.enabled && allowed
  const [binding, setBinding] = useState<OwnerBinding | null>(null)
  const [failure, setFailure] = useState<AppError | null>(null)
  const [busy, setBusy] = useState(false)
  const freeze = useActionScope(id)
  const check = useApiResource({
    enabled: platformSetup,
    cacheKey: ["bot-check", expectedSessionId, id, package_revision, credential_version], staleTime: 0,
    load: useCallback(() => checkConnection({ accessToken, expectedSessionId }, { id, credential_version, package_revision },
      AbortSignal.timeout(30000)), [accessToken, expectedSessionId, id, credential_version, package_revision]),
  })
  const details = useApiResource({
    enabled: test,
    load: useCallback(() => connectionDetails(accessToken, expectedSessionId, id), [accessToken, expectedSessionId, id]),
  })
  const { reload: reloadDetails } = details
  const delivered = details.data?.last_help_received_at ? details.data.last_help_delivered_at : null
  useEffect(() => {
    if (!binding) return
    const timer = window.setTimeout(() => setBinding(null), binding.expires_in_seconds * 1000)
    return () => window.clearTimeout(timer)
  }, [binding])
  useEffect(() => {
    if (busy || error || (online && test && delivered) || (!binding && !row.enabled && !webhook)) return
    const update = () => {
      if (document.hidden) return
      void refresh()
      if (test) void reloadDetails()
    }
    const timer = window.setInterval(update, 5000)
    document.addEventListener("visibilitychange", update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", update)
    }
  }, [test, delivered, online, busy, binding, row.enabled, webhook, error, reloadDetails, refresh])

  // Never enable a different version from the one the user has reviewed.
  // Editing is required when enabling would also discard an existing grant.
  const needsEdit = !row.runtime_config_json?.model_profile_id || (socket && !owner && !row.allowed_private_ids.length) ||
    (!socket && !!owner && row.allowed_private_ids.some(value => value !== owner))
  const canEnable = (!row.enabled || (!!owner && !allowed)) && (socket || (owner && (!webhook || online)))
  async function act(action: "bind" | "enable") {
    if (busy || error || !package_revision) return
    const owns = freeze()
    setBusy(true)
    setFailure(null)
    try {
      if (action === "bind" && canBindOwner(row)) {
        const result = await bindOwner(accessToken, expectedSessionId, id, package_revision)
        if (owns()) setBinding(result)
      } else if (action === "enable" && canEnable && !needsEdit) {
        const next = await updateConnection(accessToken, expectedSessionId, row, {
          account_id: row.account_id, display_name: row.display_name, enabled: true,
          allowed_private_ids: owner && !allowed ? [...row.allowed_private_ids, owner] : row.allowed_private_ids,
          allowed_group_ids: row.allowed_group_ids, notification_sources: row.notification_sources ?? [],
          runtime_config: runtimeDraft(row.runtime_config_json),
        })
        if (owns()) changed(next)
      }
    } catch (cause) {
      if (owns()) { setFailure(normalizeChannelError(cause)); void refresh() }
    } finally {
      if (owns()) setBusy(false)
    }
  }
  async function recheck() {
    if (busy) return
    const owns = freeze()
    setFailure(null)
    setBusy(true)
    try {
      // Binding can increment the credential version and disable the socket.
      // Only re-check this revision if the fresh list still names it.
      const current = (await refresh())?.find(item => item.id === id)
      if (!owns() || current?.credential_version !== credential_version || current.package_revision !== package_revision ||
        !current.adapter_active || current.protocol !== row.protocol) return
      if (platformSetup) void check.reload()
      if (test) void reloadDetails()
    } finally {
      if (owns()) setBusy(false)
    }
  }
  const format = (time?: string | null) => time ? new Date(time).toLocaleString(i18n.language) : t("bots.waitingMessage")
  return <AppDialog open title={row.display_name} fullscreenOnMobile
    description={t("bots.step", { step: 4, name: t("bots.setup") })}
    onOpenChange={open => { if (!open && !busy) close() }}
    footer={<AppDialogFooter className="max-md:[&>button]:min-h-11">
      <Button variant="outline" onClick={recheck} disabled={busy || check.isRefreshing}>{t("bots.recheck")}</Button>
      <Button onClick={close} disabled={busy}>{t("bots.toList")}</Button>
    </AppDialogFooter>}>
    <div className="space-y-4 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <span className="me-auto">{t(socket ? "bots.reverse" : webhook ? "bots.webhook" : "bots.stream")} · {row.account_id}</span>
        <StatusBadge status={row.enabled ? "active" : "disabled"} label={t(row.enabled ? "channels.enabled" : "channels.disabled")} />
        <StatusBadge status={online ? "active" : "pending"} label={t(webhook ? online ? "bots.verified" : "channels.unverified"
          : online ? "channels.connected" : "channels.offline")} />
      </div>
      {!isStream(row) && <>
        <ConnectionEndpoint connection={row} />
        {socket && token && <FormField label={t("channels.socketToken")} description={t("channels.socketTokenHint")}>
          <FormControl><Textarea readOnly autoComplete="off" spellCheck={false} value={token} /></FormControl>
        </FormField>}
        {(!online || !owner) && <Notice>{t(socket ? "channels.socketHint" : "channels.checkCallback")}</Notice>}
      </>}
      {row.stream_error && <Notice tone="warning">{t("bots.reconnecting")}</Notice>}
      {check.isLoading && <p role="status">{t("bots.checking")}</p>}
      <ErrorState error={check.error} onRetry={check.reload} />
      {!check.error && check.data && (Array.isArray(check.data.issues)
        ? <Readiness platform={row.protocol} issues={check.data.issues} />
        : <ErrorState error={t("bots.issuesList.unreadable")} onRetry={check.reload} />)}
      {owner ? <p>{t("packages.owner", { owner })}</p> : <>
        <p>{t(socket ? "channels.socketAfterBind" : isStream(row) ? "bots.streamBinding" : "packages.afterBind")}</p>
        {!binding && canBindOwner(row) && <Button disabled={busy || !!error} variant="outline"
          onClick={() => void act("bind")}>{t("packages.bind")}</Button>}
        {binding && <div className="space-y-2">
          <p>{t("packages.binding", { seconds: binding.expires_in_seconds })}</p>
          <div className="flex items-center gap-2 rounded-md bg-muted p-2">
            <code className="min-w-0 flex-1">{"/bind " + binding.code}</code>
            <Button variant="ghost" size="icon" aria-label={t("bots.copyBind")}
              onClick={() => void copyTextToClipboard("/bind " + binding.code)}><Copy /></Button>
          </div>
        </div>}
      </>}
      {!test && <div className="space-y-2">
        <p className="text-muted-foreground">{t("channels.scope", { private: row.allowed_private_ids.length, groups: row.allowed_group_ids.length })}</p>
        <div className="flex flex-wrap gap-2">
          {canEnable && !needsEdit && <Button disabled={busy || !!error} onClick={() => void act("enable")}>
            {t(owner && !allowed ? "bots.allowAndEnable" : "channels.enable")}
          </Button>}
          <Button variant="outline" disabled={busy || !!error} onClick={edit}>{t("channels.edit")}</Button>
        </div>
      </div>}
      <ErrorState error={error ?? failure} onRetry={recheck} />
      {test && <section className="space-y-2 border-t pt-4">
        <h3 className="font-medium">{t("bots.firstChat")}</h3>
        <p>{t("bots.help")}</p>
        <ErrorState error={details.error} onRetry={reloadDetails} />
        {details.data && !details.error && <>
          <p>{t("bots.helpReceived", { time: format(details.data.last_help_received_at) })}</p>
          <p>{t("bots.helpDelivered", { time: format(delivered) })}</p>
          <p className="text-muted-foreground">{t("bots.verifyReply")}</p>
        </>}
      </section>}
    </div>
  </AppDialog>
}

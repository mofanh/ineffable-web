import { useCallback, useEffect, useEffectEvent, useState } from "react"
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
import { canBindOwner, canStartOnBinding, isSocket, isStream, isWebhook } from "./adapters"
import { bindOwner, checkConnection,
  type ChannelConnection, type ChannelSession, type OwnerBinding, type ReadinessIssue } from "./api"
import { ConnectionEndpoint } from "./connection-endpoint"
import { OwnerChatStatus } from "./owner-chat-status"
import { BotMachineStatus, machineNeedsAttention } from "./bot-machine-status"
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

export function BotSetupDialog({ session, row, model, createdHere, autoBind, bindingRequested, token, platformSetup, close, refresh, edit, error }: {
  session: ChannelSession
  row: ChannelConnection
  platformSetup: boolean
  token?: string
  close: () => void
  refresh: () => Promise<ChannelConnection[] | null>
  createdHere: boolean
  autoBind: boolean
  bindingRequested: () => void
  model: string
  edit: () => void
  error: AppError | null
}) {
  const { t } = useTranslation()
  const { accessToken, expectedSessionId } = session
  const { id, credential_version, package_revision, owner_external_id: owner } = row
  const socket = isSocket(row)
  const webhook = isWebhook(row)
  const allowed = !!owner && row.allowed_private_ids.includes(owner)
  const online = webhook ? !!row.webhook_verified_at : row.connected
  const test = row.enabled && allowed
  const canStart = canStartOnBinding(row)
  const mayBind = canBindOwner(row) && (!webhook || online)
  const authFailed = row.last_chat?.current && row.last_chat.status === "model_authentication_failed"
  const rejected = row.last_chat?.current && row.last_chat.status === "input_rejected"
  const checkMachine = machineNeedsAttention(row)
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
  useEffect(() => {
    if (!binding) return
    const timer = window.setTimeout(() => setBinding(null), binding.expires_in_seconds * 1000)
    return () => window.clearTimeout(timer)
  }, [binding])
  useEffect(() => {
    // A second private message can arrive while the first result remains visible.
    if (busy || error || (!binding && !row.enabled && !webhook)) return
    const update = () => {
      if (document.hidden) return
      void refresh()
    }
    const timer = window.setInterval(update, 5000)
    document.addEventListener("visibilitychange", update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", update)
    }
  }, [busy, binding, row.enabled, webhook, error, refresh])

  async function bind() {
    if (busy || error || !package_revision || !mayBind || binding) return
    if (autoBind) bindingRequested()
    const owns = freeze()
    setBusy(true)
    setFailure(null)
    try {
      const result = await bindOwner(accessToken, expectedSessionId, id, package_revision,
        canStart ? credential_version : undefined)
      if (owns()) setBinding(result)
    } catch (cause) {
      if (owns()) { setFailure(normalizeChannelError(cause)); void refresh() }
    } finally {
      if (owns()) setBusy(false)
    }
  }
  // Only continue a creation initiated in this mounted session. Deep links,
  // refreshes and retries never rotate a binding code on their own.
  const startBinding = useEffectEvent(() => {
    if (!autoBind || !canStart) return
    void bind()
  })
  useEffect(() => {
    if (!autoBind || !canStart || busy || error) return
    const timer = window.setTimeout(startBinding, 0)
    return () => window.clearTimeout(timer)
  }, [autoBind, canStart, busy, error])

  async function recheck() {
    if (busy) return
    const owns = freeze()
    setFailure(null)
    setBusy(true)
    try {
      // Binding can advance the version and replace the socket.
      // Only re-check this revision if the fresh list still names it.
      const current = (await refresh())?.find(item => item.id === id)
      if (!owns() || current?.credential_version !== credential_version || current.package_revision !== package_revision ||
        !current.adapter_active || current.protocol !== row.protocol) return
      if (platformSetup) void check.reload()
    } finally {
      if (owns()) setBusy(false)
    }
  }
  return <AppDialog open title={row.display_name} fullscreenOnMobile
    description={createdHere ? t("bots.step", { step: 4, name: t("bots.setup") }) : t("bots.setup")}
    onOpenChange={open => { if (!open && !busy) close() }}
    footer={<AppDialogFooter className="max-md:[&>button]:min-h-11">
      <Button variant="outline" onClick={recheck} disabled={busy || check.isRefreshing}>{t("bots.recheck")}</Button>
      <Button onClick={close} disabled={busy}>{t("bots.toList")}</Button>
    </AppDialogFooter>}>
    <div className="space-y-4 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <span className="me-auto">{t("bots.transport")} · {t(socket ? "bots.reverse" : webhook ? "bots.webhook" : "bots.stream")}</span>
        <StatusBadge status={row.enabled ? "active" : "disabled"} label={t(row.enabled ? "channels.enabled" : "channels.disabled")} />
        <StatusBadge status={online ? "active" : "pending"} label={t(webhook ? online ? "bots.verified" : "channels.unverified"
          : online ? "channels.connected" : "channels.offline")} />
      </div>
      <p>{t("bots.replyModel", { model })}</p>
      <BotMachineStatus row={row} />
      {checkMachine && <Button variant="outline" disabled={busy || !!error} onClick={edit}>{t("sandboxMachine.edit")}</Button>}
      {!isStream(row) && <>
        <ConnectionEndpoint connection={row} />
        {socket && token && <FormField label={t("channels.socketToken")} description={t("channels.socketTokenHint")}>
          <FormControl><Textarea readOnly autoComplete="off" spellCheck={false} value={token} /></FormControl>
        </FormField>}
        {!online && <Notice>{t(socket ? "channels.socketHint" : "channels.checkCallback")}</Notice>}
      </>}
      {row.stream_error && <Notice tone="warning">{t("bots.reconnecting")}</Notice>}
      {check.isLoading && <p role="status">{t("bots.checking")}</p>}
      <ErrorState error={check.error} onRetry={check.reload} />
      {!check.error && check.data && (Array.isArray(check.data.issues)
        ? <Readiness platform={row.protocol} issues={check.data.issues} />
        : <ErrorState error={t("bots.issuesList.unreadable")} onRetry={check.reload} />)}
      {!owner && mayBind && <>
        <p>{t(canStart ? "bots.activateOnBind" : socket ? "channels.socketAfterBind" : "packages.afterBind")}</p>
        {!binding && <Button data-channel-bind disabled={busy || !!error} variant="outline"
          onClick={() => void bind()}>{t("packages.bind")}</Button>}
        {binding && <div className="space-y-2">
          <p>{t("packages.binding", { seconds: binding.expires_in_seconds })}</p>
          <div className="flex items-center gap-2 rounded-md bg-muted p-2">
            <code className="min-w-0 flex-1">{"/bind " + binding.code}</code>
            <Button variant="ghost" size="icon" aria-label={t("bots.copyBind")}
              onClick={() => void copyTextToClipboard("/bind " + binding.code)}><Copy /></Button>
          </div>
        </div>}
      </>}
      <ErrorState error={error ?? failure} onRetry={recheck} />
      {test && <section className="space-y-2 border-t pt-4">
        <h3 className="font-medium">{t("bots.firstChat")}</h3>
        <OwnerChatStatus chat={row.last_chat} showPrompt />
        {authFailed && <Button onClick={edit} disabled={busy || !!error}>{t("bots.changeModel")}</Button>}
      </section>}
      {!checkMachine && (rejected || (!test && (!!owner || (socket && !mayBind) || !row.runtime_config_json?.model_profile_id))) &&
        <Button variant="outline" disabled={busy || !!error} onClick={edit}>{t("channels.edit")}</Button>}
    </div>
  </AppDialog>
}

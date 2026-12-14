import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { Notice, StatusBadge } from "@/components/app"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { NotificationSummary } from "./notification-settings"
import { botPlatforms, canBindOwner, isSocket, isStream, isWebhook, matchesAdapter, onebotPackage, qqPackage, type ChannelAdapter } from "./adapters"
import type { ChannelConnection } from "./api"

export type ChannelAction = "toggle" | "bind" | "unbind" | "rotate" | "delete" | "details"

export function ConnectionCard({ row, adapter, busy, rotationUnknown, onEdit, onAction, onSetup, onCheck, packageLink }: {
  row: ChannelConnection
  adapter?: ChannelAdapter
  busy: boolean
  rotationUnknown: boolean
  onEdit: () => void
  onSetup: () => void
  onAction: (kind: ChannelAction) => void
  onCheck: () => void
  packageLink: (id: string) => string
}) {
  const { t, i18n } = useTranslation()
  const id = row.protocol
  const name = id === qqPackage ? t("channels.qq") : id === onebotPackage ? t("channels.onebot") : adapter?.name ?? id
  const available = matchesAdapter(row, adapter)
  const socket = isSocket(row)
  const webhook = isWebhook(row)
  const status = !available ? "channels.unavailable" : !row.enabled ? "channels.disabled"
    : webhook ? "channels.enabled" : row.connected ? "channels.connected" : "channels.offline"
  return <div data-channel={row.id} className="space-y-3 rounded-xl border p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm leading-5 font-medium wrap-anywhere">{row.display_name}</p>
        <p className="text-[13px] leading-[18px] wrap-anywhere text-muted-foreground">{name} · {row.account_id}</p>
      </div>
      <div className="flex items-center gap-3">
      <StatusBadge status={!available || !row.enabled ? "disabled" : !webhook && !row.connected ? "pending" : "active"} label={t(status)} />
      {available && botPlatforms.includes(id) && <Switch checked={row.enabled} disabled={busy || rotationUnknown}
        aria-label={t("bots.toggle", { name: row.display_name })} onCheckedChange={() => onAction("toggle")} />}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs wrap-anywhere text-muted-foreground">
      {row.runtime_config_json?.model_profile_id && <span className="max-w-full truncate">{t("bots.replyModel", { model: row.runtime_config_json.model_profile_id })}</span>}
      {isStream(row) && <span>{t("bots.stream")}</span>}
      {webhook && <span>{row.webhook_verified_at ? t("channels.verified", { time: new Date(row.webhook_verified_at).toLocaleString(i18n.language) }) : t("channels.unverified")}</span>}
      <span>{t("channels.lastReceived", { time: row.last_received_at ? new Date(row.last_received_at).toLocaleString(i18n.language) : t("channels.neverReceived") })}</span>
      <span>{t("channels.scope", { private: row.allowed_private_ids.length, groups: row.allowed_group_ids.length })}</span>
      {available && row.enabled && row.owner_external_id && <NotificationSummary value={row.notification_sources ?? []} />}
    </div>
    {available && isStream(row) && row.stream_error &&
      <Notice tone="warning">{t(row.stream_error === "credentials" ? "bots.issuesList.credentials" : "bots.reconnecting")}</Notice>}
    {!available && <Notice tone="warning">
      {t("packages.adapterMissing")} <Link className="underline" to={packageLink(id)}>{name}</Link>
    </Notice>}
    {available && webhook && !row.webhook_verified_at && <Notice>{t("channels.checkCallback")}</Notice>}
    {available && webhook && row.adapter_profile === "qqbot" && row.webhook_verified_at &&
      <p className="text-xs text-muted-foreground">{t("channels.verifyAddress")}</p>}
    {row.owner_external_id
      ? <p className="text-sm wrap-anywhere">{t("packages.owner", { owner: row.owner_external_id })}</p>
      : socket
        ? available && <p className="text-[13px] leading-[18px] text-muted-foreground">{t("channels.socketBinding")}</p>
        : <p className="text-sm">{t("packages.unbound")}</p>}
    {rotationUnknown && <Notice tone="warning">
      <p>{t("channels.rotationUnknown")}</p>
      <Button type="button" variant="outline" size="sm" className="mt-2" disabled={busy} onClick={onCheck}>{t("channels.checkRotation")}</Button>
    </Notice>}
    <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11">
      {available && botPlatforms.includes(id) && <Button size="sm" variant={row.enabled ? "outline" : "default"}
        disabled={busy || rotationUnknown} onClick={onSetup}>{t("bots.setup")}</Button>}
      <Button size="sm" variant="outline" disabled={busy || !available || rotationUnknown} onClick={onEdit}>{t("channels.edit")}</Button>
      {row.owner_external_id
        ? <Button size="sm" variant="ghost" disabled={busy || rotationUnknown} onClick={() => onAction("unbind")}>{t("packages.unbind")}</Button>
        : <Button size="sm" variant="outline" disabled={busy || !available || rotationUnknown || !canBindOwner(row)} data-channel-bind
            onClick={() => onAction("bind")}>{t("packages.bind")}</Button>}
      {socket && <Button size="sm" variant="outline" disabled={busy || !available || rotationUnknown}
        onClick={() => onAction("rotate")}>{t("channels.rotate")}</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction("details")}>{t("channels.details")}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction("delete")}>{t("channels.delete")}</Button>
    </div>
  </div>
}

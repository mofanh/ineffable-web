import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { Notice, StatusBadge } from "@/components/app"
import { Button } from "@/components/ui/button"
import { isSocket, matchesAdapter, migrationTarget, onebotPackage, qqPackage, type ChannelAdapter } from "./adapters"
import type { ChannelConnection } from "./api"

export type ChannelAction = "bind" | "unbind" | "rotate" | "delete" | "details"

export function ConnectionCard({ row, adapter, busy, rotationUnknown, onEdit, onAction, onCheck, packageLink }: {
  row: ChannelConnection
  adapter?: ChannelAdapter
  busy: boolean
  rotationUnknown: boolean
  onEdit: () => void
  onAction: (kind: ChannelAction) => void
  onCheck: () => void
  packageLink: (id: string) => string
}) {
  const { t, i18n } = useTranslation()
  const pending = migrationTarget(row.protocol)
  const id = pending ?? row.protocol
  const name = id === qqPackage ? t("channels.qq") : id === onebotPackage ? t("channels.onebot") : adapter?.name ?? id
  const available = matchesAdapter(row, adapter)
  const socket = isSocket(row)
  const status = !available ? "channels.unavailable" : !row.enabled ? "channels.disabled"
    : !socket ? "channels.enabled" : row.connected ? "channels.connected" : "channels.offline"
  return <div data-channel={row.id} className="space-y-3 rounded-xl border p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm leading-5 font-medium wrap-anywhere">{row.display_name}</p>
        <p className="text-[13px] leading-[18px] wrap-anywhere text-muted-foreground">{name} · {row.account_id}</p>
      </div>
      <StatusBadge status={!available || !row.enabled ? "disabled" : socket && !row.connected ? "pending" : "active"} label={t(status)} />
    </div>
    {pending ? <Notice tone="warning">
      <p>{t("channels.migration", { platform: name })}</p>
      <div className="mt-2 flex flex-wrap gap-4">
        <Link className="underline" to={packageLink("ineffable.im")}>{t("channels.im")}</Link>
        <Link className="underline" to={packageLink(pending)}>{name}</Link>
      </div>
    </Notice> : <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs wrap-anywhere text-muted-foreground">
        {!socket && <span>{t(row.webhook_verified_at ? "channels.verified" : "channels.unverified")}</span>}
        <span>{t("channels.lastReceived", { time: row.last_received_at ? new Date(row.last_received_at).toLocaleString(i18n.language) : t("channels.neverReceived") })}</span>
        <span>{t("channels.scope", { private: row.allowed_private_ids.length, groups: row.allowed_group_ids.length })}</span>
      </div>
      {!available && <Notice tone="warning">
        {t("packages.adapterMissing")} <Link className="underline" to={packageLink(id)}>{name}</Link>
      </Notice>}
      {available && !socket && !row.webhook_verified_at && <Notice>{t("channels.checkCallback")}</Notice>}
      {!socket && <p className="text-sm wrap-anywhere">{row.owner_external_id ? t("packages.owner", { owner: row.owner_external_id }) : t("packages.unbound")}</p>}
      {rotationUnknown && <Notice tone="warning">
        <p>{t("channels.rotationUnknown")}</p>
        <Button type="button" variant="outline" size="sm" className="mt-2" disabled={busy} onClick={onCheck}>{t("channels.checkRotation")}</Button>
      </Notice>}
      <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11">
        <Button size="sm" variant="outline" disabled={busy || !available || rotationUnknown} onClick={onEdit}>{t("channels.edit")}</Button>
        {socket ? <Button size="sm" variant="outline" disabled={busy || !available || rotationUnknown}
          onClick={() => onAction("rotate")}>{t("channels.rotate")}</Button>
          : row.owner_external_id
            ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction("unbind")}>{t("packages.unbind")}</Button>
            : <Button size="sm" variant="outline" disabled={busy || !available} data-channel-bind
                onClick={() => onAction("bind")}>{t("packages.bind")}</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction("details")}>{t("channels.details")}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction("delete")}>{t("channels.delete")}</Button>
      </div>
    </>}
  </div>
}

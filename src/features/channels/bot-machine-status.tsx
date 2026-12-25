import { useTranslation } from "react-i18next"
import { StatusBadge } from "@/components/app"
import type { ChannelConnection } from "./api"

export function machineNeedsAttention(row: ChannelConnection) {
  return (row.last_chat?.current && row.last_chat.status === "sandbox_unavailable") ||
    Boolean(row.runtime_config_json?.sandbox && row.sandbox_availability !== "ready")
}

// Connection and execution are independent. Never infer machine access from
// the IM socket, the last reply or the presence of a saved environment ID.
export function BotMachineStatus({ row }: {
  row: Pick<ChannelConnection, "sandbox_availability"> & Partial<Pick<ChannelConnection, "runtime_config_json">>
}) {
  const { t } = useTranslation()
  const sandbox = row.runtime_config_json?.sandbox
  const state = !sandbox && row.sandbox_availability == null ? "none" : row.sandbox_availability === "ready" || row.sandbox_availability === "offline"
    ? row.sandbox_availability : "unavailable"
  return <div className="space-y-1 text-xs wrap-anywhere" data-bot-machine={state}>
    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>{t("sandboxMachine.title")}</span>
      {state === "none" ? <span>{t("chat.composer.noSandbox")}</span> : <>
        <StatusBadge status={state} tone={state === "ready" ? "success" : "warning"} label={t(`sandboxMachine.${state}`)} />
        {sandbox && <span>{t(sandbox.required ? "sandboxMachine.required" : "sandboxMachine.preferred")}</span>}
      </>}
    </div>
    {state === "offline" && sandbox && <p className="text-amber-700 dark:text-amber-400">
      {t(sandbox.required ? "sandboxMachine.blocked" : "sandboxMachine.optionalOffline")}
    </p>}
    {state === "unavailable" && <p className="text-amber-700 dark:text-amber-400">{t("sandboxMachine.checkAccess")}</p>}
  </div>
}

import { useTranslation } from "react-i18next"
import { AlertCircle, CheckCircle2 } from "lucide-react"
import type { ConnectionDetails, OwnerChat } from "./api"

// A platform receipt can also be for an error notification. Only the
// Gateway can correlate a regular private input with its model run and reply.
export function OwnerChatStatus({ chat, showPrompt = false }: { chat?: OwnerChat | null; showPrompt?: boolean }) {
  const { t, i18n } = useTranslation()
  const failure = chat?.status === "model_authentication_failed" || chat?.status === "failed" ||
    chat?.status === "delivery_failed" || chat?.status === "input_rejected" || chat?.status === "sandbox_unavailable"
  const current = chat?.current === true
  const delivered = current && chat.status === "delivered"
  const showResult = chat && (current || failure)
  if (!showResult && !showPrompt) return null
  return <div className="space-y-1 text-sm wrap-anywhere" role="status">
    {showResult && <div data-owner-chat={chat.status} className="flex items-start gap-2">
      {failure && <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />}
      {delivered && <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />}
      <div>
        <p className="text-xs text-muted-foreground">{t(current ? "bots.latestChat" : "bots.previousChat",
          { time: new Date(chat.received_at).toLocaleString(i18n.language) })}</p>
        <p>{t(`bots.chatStatus.${chat.status}`)}</p>
      </div>
    </div>}
    {showPrompt && !current && <p>{t("bots.sendMessage")}</p>}
  </div>
}

// Compare exact projected values only to avoid repeating the same notice.
// A failed latest chat can coexist with a different historical failure.
export function OwnerChatHistory({ details }: { details: ConnectionDetails }) {
  const { t, i18n } = useTranslation()
  const { last_chat: latest, last_failure: failure } = details
  if (!failure || !["failed", "model_authentication_failed", "input_rejected", "sandbox_unavailable"].includes(failure.status)) return null
  if (latest?.status === failure.status && latest.received_at === failure.received_at &&
    latest.current === failure.current) return null
  return <details className="text-sm text-muted-foreground wrap-anywhere" data-owner-chat-history>
    <summary className="cursor-pointer py-2 max-md:min-h-11">
      {t("bots.lastFailure", { time: new Date(failure.received_at).toLocaleString(i18n.language) })}
    </summary>
    <p>{t(failure.status === "model_authentication_failed" ? "bots.pastModelFailure"
      : failure.status === "sandbox_unavailable" ? "bots.pastMachineFailure"
      : failure.status === "input_rejected" ? "bots.pastRejection" : "bots.pastFailure")}</p>
  </details>
}

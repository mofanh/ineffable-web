import { ChevronDownIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { ConversationModelAttempt } from "@/lib/api/api-client"
import { formatConversationDuration } from "../model/conversation-duration"
import { modelFailureTranslationKey } from "../model/model-failure-presentation"

export function ModelAttempts({ attempts }: { attempts: readonly ConversationModelAttempt[] }) {
  const { t } = useTranslation()
  if (!attempts.length) return null
  const last = attempts[attempts.length - 1]
  const elapsed = formatConversationDuration(last.metrics?.elapsed_ms ??
    (attempts.every(attempt => attempt.latency_ms != null)
      ? attempts.reduce((sum, attempt) => sum + (attempt.latency_ms ?? 0), 0)
      : null))
  const label = last.attempt > 1 ? t("chat.modelAttempts.retried", { count: last.attempt - 1 })
    : t("chat.modelAttempts.title")
  return <details className="chat-model-attempts" data-model-attempts>
    <summary>
      <span>{elapsed ? `${label} · ${elapsed}` : label}</span>
      <ChevronDownIcon size={14} aria-hidden="true" />
    </summary>
    <ol>
      {attempts.map(attempt => {
        const failure = modelFailureTranslationKey(attempt.error_code)
        return <li key={`${attempt.request_id}:${attempt.attempt}`}>
          <span>{t("chat.modelAttempts.attempt", { number: attempt.attempt })}</span>
          <span>{failure ? t(`chat.gateway.modelFailure.${failure}`) : t(`chat.modelAttempts.${attempt.status}`)}</span>
          <span>{formatConversationDuration(attempt.latency_ms)}</span>
        </li>
      })}
    </ol>
  </details>
}

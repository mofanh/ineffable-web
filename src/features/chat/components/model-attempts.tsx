import { useEffect, useState } from "react"
import { ChevronDownIcon, WifiIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { ConversationModelAttempt } from "@/lib/api/api-client"
import { formatConversationDuration } from "../model/conversation-duration"
import { modelFailureTranslationKey } from "../model/model-failure-presentation"
import { modelAttemptsDuration } from "../model/conversation-model-measurements"

function retryReason(attempt: ConversationModelAttempt) {
  return attempt.error_code === "model_request_timeout" ? "timeout"
    : attempt.error_code === "model_transport" ? "transport" : "unavailable"
}

function RetryStatus({ attempt }: { attempt: ConversationModelAttempt }) {
  const { t } = useTranslation()
  const retry = attempt.retry!
  const [now, setNow] = useState(Date.now)
  const deadline = retry.scheduledAt + retry.delayMs
  const waiting = retry.phase === "waiting"
  const seconds = Math.ceil(Math.min(retry.delayMs, Math.max(0, deadline - now)) / 1000)
  useEffect(() => {
    if (!waiting) return
    const tick = () => {
      const next = Date.now()
      setNow(next)
      if (next >= deadline) clearInterval(timer)
    }
    const timer = setInterval(tick, 200)
    tick()
    return () => clearInterval(timer)
  }, [deadline, waiting])
  const label = !waiting ? "sending" : seconds ? "waiting" : "due"
  return <span role="status" aria-atomic="true" data-retry-phase={retry.phase}>
    {t(`chat.modelAttempts.${retryReason(attempt)}`)}{retry.httpStatus ? " (HTTP " + retry.httpStatus + ")" : ""} · {" "}
    {t(`chat.modelAttempts.${label}`, { seconds, index: attempt.attempt, limit: retry.limit })}
  </span>
}

export function ModelAttempts({ attempts }: { attempts: readonly ConversationModelAttempt[] }) {
  const { t } = useTranslation()
  if (!attempts.length) return null
  const last = attempts[attempts.length - 1]
  const elapsed = formatConversationDuration(modelAttemptsDuration(attempts))
  const active = last.retry && last.retry.phase !== "ended"
  const label = last.retry && last.run_status === "cancelled" ? t("chat.modelAttempts.stopped")
    : last.attempt > 1 ? t("chat.modelAttempts.retried", { count: last.attempt - 1 })
    : t("chat.modelAttempts.title")
  return <details className="chat-model-attempts" data-model-attempts>
    <summary>
      {active ? <><WifiIcon size={14} aria-hidden="true" /><RetryStatus key={last.attempt} attempt={last} /></>
        : <span>{elapsed ? `${label} · ${elapsed}` : label}</span>}
      <ChevronDownIcon size={14} aria-hidden="true" />
    </summary>
    <ol>
      {attempts.map(attempt => {
        const failure = modelFailureTranslationKey(attempt.error_code)
        return <li key={`${attempt.request_id}:${attempt.attempt}`}>
          <span>{t("chat.modelAttempts.attempt", { number: attempt.attempt })}</span>
          <span>
            {attempt.retry ? t(`chat.modelAttempts.${retryReason(attempt)}`)
              : failure ? t(`chat.gateway.modelFailure.${failure}`) : t(`chat.modelAttempts.${attempt.status}`)}
            {attempt.retry?.httpStatus && " (HTTP " + attempt.retry.httpStatus + ")"}
            {attempt.retry && <> · {t("chat.modelAttempts.delay", { delay: attempt.retry.delayMs })}</>}
          </span>
          <span>{formatConversationDuration(attempt.latency_ms)}</span>
        </li>
      })}
    </ol>
  </details>
}

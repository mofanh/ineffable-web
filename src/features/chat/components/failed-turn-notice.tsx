import { CircleAlertIcon, RotateCcwIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import type { UserEntry } from "../gateway-chat-types"
import type { FailedTurn } from "../model/failed-turns"
import { modelFailureTranslationKey } from "../model/model-failure-presentation"

export function FailedTurnNotice({ failure, onRetry }: {
  failure?: FailedTurn
  onRetry?: (input: UserEntry) => void
}) {
  const { t, i18n } = useTranslation()
  if (!failure) return null
  const reason = modelFailureTranslationKey(failure.code, failure.limit)
  const input = failure.input
  const capped = reason === "outputLimit"
  const retryAt = failure.limit?.retry_at_ms
  const time = retryAt && new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  }).format(retryAt)
  const details = (failure.details || failure.limit) && JSON.stringify({ ...failure.details, ...failure.limit })
  return <div role="status" data-chat-turn-state="failed"
    className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
    {reason ? <div className="@container w-full">
      <div className="grid grid-cols-[10px_minmax(0,1fr)] items-start gap-x-2 py-0.5 text-[13px] leading-5 @sm:grid-cols-[10px_minmax(0,1fr)_auto]">
        <span aria-hidden="true" className={`mt-[5px] size-2.5 rounded-full ${capped ? "bg-amber-500" : "bg-destructive"}`} />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <span className={`mr-1.5 font-semibold ${capped ? "text-amber-700 dark:text-amber-400" : "text-destructive"}`}>
            {capped ? t("chat.turnState.outputLimitTitle") : t("chat.turnState.failureTitle")}
          </span>
          <span className="text-muted-foreground">{t(`chat.gateway.modelFailure.${reason}`)}
            {time && <> {t("chat.gateway.modelFailure.retryEstimate", { time })}</>}
          </span>
          {!capped && details && details !== "{}" &&
            <code className="ms-1.5 text-xs text-muted-foreground">{details}</code>}
        </div>
        {!capped && <code className="col-start-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere] @sm:col-start-3">
          {failure.code}
        </code>}
      </div>
    </div> : <span className="flex min-w-0 items-center gap-1.5 text-destructive">
      <CircleAlertIcon className="size-4 shrink-0" aria-hidden="true" />
      {failure.code === "definition_fingerprint_mismatch" ? t("chat.turnState.agentChanged")
        : failure.code === "run_lease_expired" ? t("chat.turnState.executionInterrupted")
        : t("chat.turnState.failed")}
    </span>}
    {input && onRetry && <Button type="button" variant="ghost" size="sm"
      onClick={() => onRetry(input)}>
      <RotateCcwIcon aria-hidden="true" className="size-3.5" />{t("chat.turnState.retry")}
    </Button>}
  </div>
}

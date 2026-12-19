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
  const { t } = useTranslation()
  if (!failure) return null
  const reason = modelFailureTranslationKey(failure.code)
  const input = failure.input
  return <div role="status" data-chat-turn-state="failed"
    className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
    <span className="flex min-w-0 items-center gap-1.5 text-destructive">
      <CircleAlertIcon className="size-4 shrink-0" aria-hidden="true" />
      {failure.code === "definition_fingerprint_mismatch" ? t("chat.turnState.agentChanged")
        : failure.code === "run_lease_expired" ? t("chat.turnState.executionInterrupted")
        : reason ? t(`chat.gateway.modelFailure.${reason}`) : t("chat.turnState.failed")}
    </span>
    {input && onRetry && <Button type="button" variant="ghost" size="sm"
      onClick={() => onRetry(input)}>
      <RotateCcwIcon aria-hidden="true" className="size-3.5" />{t("chat.turnState.retry")}
    </Button>}
  </div>
}

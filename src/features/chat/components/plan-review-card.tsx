import * as React from "react"
import { useTranslation } from "react-i18next"
import { OpenResource } from "@/app/dsh/resource-actions"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { planTitle, type PlanReview } from "../api/conversation-planning"

export function PlanReviewCard({ plan, conversation, actions, status, error }: {
  plan: PlanReview; conversation: string; status?: string; error?: string | null
  actions?: { disabled: boolean; approve(): void; revise(feedback: string): void; dismiss?: () => void }
}) {
  const { t } = useTranslation()
  const [feedback, setFeedback] = React.useState("")
  return <section data-plan-review={plan.id} className="rounded-xl border border-border bg-muted/20 px-4 py-3 text-sm">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <h3 className="min-w-0 flex-1 break-words font-medium">{planTitle(plan.markdown) || t("planning.review")}</h3>
      <Button asChild variant="outline" size="sm">
        <OpenResource target={{ kind: "plan", conversation, review: plan.id }}>{t("planning.open")}</OpenResource>
      </Button>
    </div>
    {status && <p className="mt-1 text-xs text-muted-foreground" role="status">{status}</p>}
    {actions && <div className="mt-3 space-y-2">
      <Textarea rows={2} maxLength={2000} aria-label={t("planning.feedback")} placeholder={t("planning.feedback")}
        disabled={actions.disabled} value={feedback} onChange={event => setFeedback(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="button" disabled={actions.disabled} onClick={actions.approve}>{t("planning.approve")}</Button>
        <Button size="sm" variant="outline" type="button" disabled={actions.disabled} onClick={() => actions.revise(feedback)}>{t("planning.revise")}</Button>
        {actions.dismiss && <Button size="sm" variant="ghost" type="button" disabled={actions.disabled} onClick={actions.dismiss}>{t("planning.dismiss")}</Button>}
      </div>
    </div>}
    {error && <p className="mt-2 text-xs text-destructive" role="alert">{error}</p>}
  </section>
}

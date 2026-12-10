import * as React from "react"
import { useTranslation } from "react-i18next"
import { FileTypeIcon } from "@/app/dsh/document-primitives.js"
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
  const title = planTitle(plan.markdown) || t("planning.review")
  const titleId = React.useId()
  return <section data-plan-review={plan.id} className="min-w-0 rounded-xl border border-border bg-muted/20 text-sm">
    <OpenResource target={{ kind: "plan", conversation, review: plan.id }}
      aria-label={t("planning.open")} aria-describedby={titleId}
      className="flex min-h-[58px] w-full min-w-0 items-center gap-2.5 rounded-xl p-2.5 text-start hover:bg-muted/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
        <FileTypeIcon path="plan.md" size={20} />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span id={titleId} className="truncate text-[13px] leading-5 font-medium" title={title}>{title}</span>
        {status && <span role="status" className="text-[11px] leading-4 text-muted-foreground">{status}</span>}
      </span>
      <span aria-hidden="true" className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs">{t("planning.open")}</span>
    </OpenResource>
    {actions && <div className="space-y-2 border-t border-border px-3 py-3">
      <Textarea rows={2} maxLength={2000} className="bg-background" aria-label={t("planning.feedback")}
        placeholder={t("planning.feedback")} disabled={actions.disabled} value={feedback}
        onChange={event => setFeedback(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="button" disabled={actions.disabled} onClick={actions.approve}>{t("planning.approve")}</Button>
        <Button size="sm" variant="outline" type="button" disabled={actions.disabled} onClick={() => actions.revise(feedback)}>{t("planning.revise")}</Button>
        {actions.dismiss && <Button size="sm" variant="ghost" type="button" disabled={actions.disabled} onClick={actions.dismiss}>{t("planning.dismiss")}</Button>}
      </div>
    </div>}
    {error && <p className="px-3 pb-3 text-xs text-destructive" role="alert">{error}</p>}
  </section>
}

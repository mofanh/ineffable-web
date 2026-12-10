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
  const statusId = status ? `${titleId}-status` : undefined
  return <section data-plan-review={plan.id} className="min-w-0 rounded-xl border border-border bg-muted/20 text-sm">
    <div className="relative flex min-h-[58px] min-w-0 items-center gap-2.5 rounded-xl p-2.5 text-start [@media(hover:hover)]:hover:bg-muted/70">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
        <FileTypeIcon path="plan.md" size={20} />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <h3 id={titleId} className="truncate text-[13px] leading-5 font-medium" title={title}>{title}</h3>
        {status && <p id={statusId} role="status" className="text-[11px] leading-4 text-muted-foreground">{status}</p>}
      </div>
      <span aria-hidden="true" className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs">{t("planning.open")}</span>
      <OpenResource target={{ kind: "plan", conversation, review: plan.id }} title={title}
        aria-label={t("planning.open")} aria-describedby={statusId ? `${titleId} ${statusId}` : titleId}
        className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-default" />
    </div>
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

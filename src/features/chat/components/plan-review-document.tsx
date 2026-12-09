import { useCallback, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { documentClass, parseDocument, renderDocument } from "@/app/dsh/markdown-renderer.js"
import { DataState } from "@/components/app/data-state"
import { useAuthSession } from "@/features/auth/app-session"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { useApiResource } from "@/lib/app/use-api-resource"
import { planTitle, readPlanReview } from "../api/conversation-planning"

export function PlanReviewDocument({ conversation, review }: { conversation: string; review: string }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const load = useCallback(() => readPlanReview(accessToken!, currentSessionId!, conversation, review), [accessToken, currentSessionId, conversation, review])
  const resource = useApiResource({ enabled: Boolean(accessToken && currentSessionId), load })
  const markdown = resource.data?.markdown
  const title = (markdown ? planTitle(markdown) : "") || t("planning.review")
  useDocumentTitle(title)
  const body = useMemo(() => markdown ? renderDocument(parseDocument(markdown), {
    code: { copyLabel: t("common.copy"), copiedLabel: t("fileReferences.copied"),
      toolbarLabels: { codeLabel: t("workbench.code"), wrapLabel: t("workbench.wrap"), unwrapLabel: t("workbench.unwrap") } },
    footnotes: t("workbench.footnotes"),
  }, () => undefined) : null, [markdown, t])
  return <section className="mx-auto max-w-3xl px-6 py-5" data-plan-preview={review} aria-label={title}>
    <DataState state={resource.state} error={resource.error} onRetry={() => void resource.reload()}>
      <article className={documentClass}>{body}</article>
    </DataState>
  </section>
}

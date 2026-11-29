import { useCallback, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { documentClass, parseDocument, renderDocument } from "@/app/dsh/markdown-renderer.js"
import { DataState } from "@/components/app/data-state"
import { useAuthSession } from "@/features/auth/app-session"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { useApiResource } from "@/lib/app/use-api-resource"
import { getCompactionSummary } from "../api/context-records"

export function CompactionDocument({ conversation, record }: { conversation: string; record: string }) {
  const { t } = useTranslation()
  const { accessToken } = useAuthSession()
  const title = t("chat.contextRecords.summary")
  useDocumentTitle(title)
  const load = useCallback(() => getCompactionSummary(accessToken!, conversation, record), [accessToken, conversation, record])
  const resource = useApiResource({ enabled: Boolean(accessToken), load })
  const summary = resource.data?.summary
  const body = useMemo(() => summary ? renderDocument(parseDocument(summary), {
    code: { copyLabel: t("common.copy"), copiedLabel: t("fileReferences.copied"),
      toolbarLabels: { codeLabel: t("workbench.code"), wrapLabel: t("workbench.wrap"), unwrapLabel: t("workbench.unwrap") } },
    footnotes: t("workbench.footnotes"),
  }, () => undefined) : null, [summary, t])
  return <section className="mx-auto max-w-3xl px-6 py-5" data-compaction-preview={record} aria-label={title}>
    <DataState state={resource.state} error={resource.error} onRetry={() => void resource.reload()}>
      {resource.data?.truncated && <p className="mb-4 text-sm text-muted-foreground">{t("chat.contextRecords.summaryTruncated")}</p>}
      <article className={documentClass}>{body}</article>
    </DataState>
  </section>
}

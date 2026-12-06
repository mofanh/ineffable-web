import { useCallback, useContext, useEffect, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { DocumentScope, editorKey, useDocumentBook } from "@/features/workspace/model/document-editors"
import { AutomationDraft } from "./automation-draft"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { readAutomation } from "./automation-resources"
import { useApiResource } from "@/lib/app/use-api-resource"
import { AutomationEditor } from "./automation-editor"
import { automationTriggerLabel } from "./automation-trigger-label"

export function AutomationDocument({ id }: { id: string }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const scope = useContext(DocumentScope)!
  const book = useDocumentBook()
  const key = editorKey(scope, "automation", id)
  const editing = useSyncExternalStore(book.subscribeDrafts, () => book.automation(key))
  const load = useCallback(() => readAutomation(accessToken!, currentSessionId, id), [accessToken, currentSessionId, id])
  const rule = useApiResource({ cacheKey: ["automation", currentSessionId, id], enabled: !!accessToken, load, staleTime: 0 })
  useDocumentTitle(rule.data?.name)
  const denied = [401, 403, 404].includes(rule.error?.status ?? 0)
  useEffect(() => { if (denied && editing) book.close(key, editing) }, [denied, book, key, editing])
  if (editing && !denied) return <AutomationEditor inline shared={editing} automation={editing.automation} close={() => book.close(key, editing)} />
  if (!rule.data) return <div className="p-4" role="status">
    {rule.error ? <><ErrorState error={rule.error.message} />
      <Button variant="outline" onClick={() => void rule.reload()}>{t("common.retry")}</Button></> : t("common.loading")}
  </div>
  return <section className="space-y-3 p-4" data-automation-document={id}>
    <h2 className="text-base font-semibold">{rule.data.name}</h2>
    {rule.data.description && <p>{rule.data.description}</p>}
    <p>{automationTriggerLabel(rule.data)}</p>
    <p className="whitespace-pre-wrap text-sm">{rule.data.message}</p>
    {rule.error && <ErrorState error={rule.error.message} />}
    <Button variant="outline" onClick={() => { if (rule.data) book.editAutomation(key, () => new AutomationDraft(rule.data!, currentSessionId)) }}>{t("automation.form.editTitle")}</Button>
  </section>
}

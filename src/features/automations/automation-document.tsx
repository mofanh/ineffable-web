import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { getAutomation, type Automation } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { AutomationEditor } from "./automation-editor"
import { automationTriggerLabel } from "./automation-trigger-label"

export function AutomationDocument({ id }: { id: string }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const [editing, setEditing] = useState<Automation | null>(null)
  const load = useCallback(async () => (await getAutomation(accessToken!, id)).automation, [accessToken, id])
  const rule = useApiResource({ cacheKey: ["automation", currentSessionId, id], enabled: !!accessToken, load, staleTime: 0 })
  useDocumentTitle(rule.data?.name)
  if (!rule.data) return <div className="p-4" role="status">
    {rule.error ? <><ErrorState error={rule.error.message} />
      <Button variant="outline" onClick={() => void rule.reload()}>{t("common.retry")}</Button></> : t("common.loading")}
  </div>
  if (editing) return <AutomationEditor inline automation={editing} close={() => setEditing(null)} />
  return <section className="space-y-3 p-4" data-automation-document={id}>
    <h2 className="text-base font-semibold">{rule.data.name}</h2>
    {rule.data.description && <p>{rule.data.description}</p>}
    <p>{automationTriggerLabel(rule.data)}</p>
    <p className="whitespace-pre-wrap text-sm">{rule.data.message}</p>
    {rule.error && <ErrorState error={rule.error.message} />}
    <Button variant="outline" onClick={() => setEditing(rule.data)}>{t("automation.form.editTitle")}</Button>
  </section>
}

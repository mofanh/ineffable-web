import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { ShieldCheckIcon } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useApiResource } from "@/lib/app/use-api-resource"

type Permissions = { revision: number; read_only: boolean }

export function ConversationPermissionSetting({ conversation, onChange }: { conversation: string; onChange(): void }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { getConversationSelectionIdentity } = useConversationSession()
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState("")
  const path = `/gateway/v1/conversations/${encodeURIComponent(conversation)}/tool-permissions`
  const permissions = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["conversation-tool-permissions", currentSessionId, conversation],
    staleTime: 0,
    load: useCallback(() => requestApiJson<Permissions>(path, { accessToken, expectedSessionId: currentSessionId ?? undefined }),
      [path, accessToken, currentSessionId]),
  })

  async function save(value: string) {
    if (!permissions.data || !currentSessionId || saving) return
    const owner = getConversationSelectionIdentity()
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return current.sessionId === owner.sessionId && current.version === owner.version
    }
    setSaving(true)
    setProblem("")
    try {
      const updated = await requestApiJson<Permissions>(path, {
        method: "PUT", accessToken, expectedSessionId: currentSessionId,
        body: { revision: permissions.data.revision, read_only: value === "read_only" },
      })
      if (ownsSelection()) { permissions.setData(updated); onChange() }
    } catch (error) {
      if (ownsSelection()) {
        setProblem(normalizeAppError(error).message)
        void permissions.reload()
      }
    } finally { if (ownsSelection()) setSaving(false) }
  }

  const value = permissions.data ? permissions.data.read_only ? "read_only" : "standard" : ""
  return <div className="space-y-1">
    <PermissionPicker value={value} disabled={saving || !permissions.data || permissions.state === "error"} onChange={next => void save(next)} />
    {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
    {permissions.state === "error" && <Button size="sm" type="button" variant="ghost" onClick={() => void permissions.reload()}>{t("common.retry")}</Button>}
  </div>
}

export function DraftPermissionSetting({ readOnly, disabled, onChange }: { readOnly: boolean; disabled: boolean; onChange(value: boolean): void }) {
  return <PermissionPicker value={readOnly ? "read_only" : "standard"} disabled={disabled} onChange={value => onChange(value === "read_only")} />
}

function PermissionPicker({ value, disabled, onChange }: { value: string; disabled: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="chat-run-option" aria-label={t("toolPermissions.label")}
        aria-description={t("toolPermissions.hint")} title={t("toolPermissions.hint")}>
        <ShieldCheckIcon aria-hidden="true" />
        <span>{t("chat.composer.permissions")}</span>
        <span className="ms-auto truncate text-muted-foreground"><SelectValue placeholder={t("common.loading")} /></span>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="standard">{t("toolPermissions.standard")}</SelectItem>
        <SelectItem value="read_only">{t("toolPermissions.readOnly")}</SelectItem>
      </SelectContent>
    </Select>
  )
}

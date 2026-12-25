import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAuthSession } from "@/features/auth/app-session"
import { saveConversationPreferences } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { confirm } from "@/lib/app/confirm"
import { conversationPreferenceKey, useConversationPreferences } from "@/lib/app/conversation-preferences"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"

export function NewConversationPermission() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId: session } = useAuthSession()
  const resource = useConversationPreferences(accessToken ?? "", session)
  const [saving, setSaving] = useState(false)
  const capture = useActionScope(session ?? "")
  const id = useId()
  const current = resource.data
  const mode = current?.defaults_json.new_conversation_permission ?? "machine"

  async function change(next: string) {
    if (!current || !accessToken || !session || saving || resource.error || next === mode) return
    if (next !== "machine" && next !== "standard" && next !== "full" && next !== "read_only") return
    const owns = captureAuthSession(accessToken, session)
    const mounted = capture()
    setSaving(true)
    try {
      if (next === "full" && !await confirm({
        title: t("toolPermissions.confirmTitle"),
        description: t("toolPermissions.confirmAccount"),
        confirmLabel: t("toolPermissions.enable"),
        variant: "destructive",
      })) return
      if (!owns() || !mounted()) return
      const defaults_json = { ...current.defaults_json }
      if (next === "machine") delete defaults_json.new_conversation_permission
      else defaults_json.new_conversation_permission = next
      const saved = await saveConversationPreferences(accessToken, { ...current, defaults_json }, session)
      if (!owns()) return
      if (!Number.isSafeInteger(saved.version) || saved.version <= current.version ||
          !saved.defaults_json || saved.defaults_json.new_conversation_permission !== defaults_json.new_conversation_permission) {
        throw new Error(t("toolPermissions.unconfirmed"))
      }
      if (!mounted()) {
        invalidateApiResourceCache(conversationPreferenceKey(session), true)
        return
      }
      resource.setData(previous => previous && previous.version > saved.version ? previous : saved)
      notify.success({ title: t("toolPermissions.defaultSaved") })
    } catch (error) {
      if (!owns()) return
      invalidateApiResourceCache(conversationPreferenceKey(session), true)
      if (mounted()) {
        const failure = normalizeAppError(error)
        notify.error({ title: t("common.operationFailed"),
          description: failure.status === 409 ? t("chat.header.preferencesChanged") : failure.message })
      }
    } finally {
      if (mounted()) setSaving(false)
    }
  }

  return <div className="settings-overlay-preference">
    <label htmlFor={id}>{t("toolPermissions.newChats")}</label>
    {resource.error ? <Button type="button" variant="outline" onClick={() => void resource.reload()}>
      {t("toolPermissions.unavailable")} · {t("common.retry")}
    </Button> : <Select disabled={saving || !current} value={current ? mode : ""} onValueChange={next => void change(next)}>
      <SelectTrigger id={id} aria-describedby={id + "-hint"} className="min-w-36 max-md:data-[size=default]:h-11">
        <SelectValue placeholder={t("common.loading")} />
      </SelectTrigger>
      <SelectContent position="popper" collisionPadding={10}>
        <SelectItem value="machine">{t("toolPermissions.machineDefault")}</SelectItem>
        <SelectItem value="read_only">{t("toolPermissions.readOnly")}</SelectItem>
        <SelectItem value="standard">{t("toolPermissions.standard")}</SelectItem>
        <SelectItem value="full">{t("toolPermissions.full")}</SelectItem>
      </SelectContent>
    </Select>}
    <p id={id + "-hint"} className="w-full text-xs leading-5 text-muted-foreground">{t("toolPermissions.newChatsHint")}</p>
  </div>
}

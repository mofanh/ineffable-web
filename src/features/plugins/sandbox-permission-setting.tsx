import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ErrorState, FormField } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { notify } from "@/lib/app/notifications"
import { confirmFullAccess, sandboxPermissionKey, saveSandboxPermission, useSandboxPermissions } from "@/lib/app/sandbox-tool-permissions"
import { useActionScope } from "@/lib/app/use-action-scope"

export function SandboxPermissionSetting({ token, session, environment, machine, className }: {
  token: string
  session: string | null
  environment: string
  machine?: string
  className: string
}) {
  const { t } = useTranslation()
  const permissions = useSandboxPermissions(token, session, !!machine)
  const current = permissions.data?.find(row => row.environment_id === environment)
  const [saving, setSaving] = useState(false)
  const capture = useActionScope(JSON.stringify([session, environment, !!machine]))

  async function change(full: boolean) {
    if (!machine || !session || !current || saving || permissions.error || full === current.full_access) return
    const ownsSession = captureAuthSession(token, session)
    const ownsPage = capture()
    setSaving(true)
    try {
      if (full && !await confirmFullAccess(machine, "default")) return
      if (!ownsSession() || !ownsPage()) return
      const saved = await saveSandboxPermission(token, session, { ...current, full_access: full })
      if (!ownsSession()) return
      if (!ownsPage()) {
        invalidateApiResourceCache(sandboxPermissionKey(session))
        return
      }
      permissions.setData(rows => (rows ?? []).map(row => row.environment_id === environment &&
        row.revision < saved.revision ? saved : row))
      notify.success({ title: t("toolPermissions.defaultSaved") })
    } catch (error) {
      if (!ownsSession()) return
      invalidateApiResourceCache(sandboxPermissionKey(session), true)
      if (ownsPage()) notify.error({ title: t("common.operationFailed"), description: normalizeAppError(error).message })
    } finally {
      if (ownsPage()) setSaving(false)
    }
  }

  return <div className="max-w-lg space-y-2">
    <FormField label={t("toolPermissions.defaultLabel")}
      description={t(permissions.data && !current ? "toolPermissions.ownerOnly" : "toolPermissions.defaultHint")}>
      <FormControl>
        <select className={className} disabled={!current || saving || !!permissions.error}
          value={current ? current.full_access ? "full" : "standard" : ""}
          onChange={event => void change(event.target.value === "full")}>
          {!current && <option value="">{t(!environment ? "toolPermissions.chooseMachine" :
            machine && !permissions.error && !permissions.data ? "common.loading" : "toolPermissions.unavailable")}</option>}
          <option value="standard">{t("toolPermissions.standard")}</option>
          <option value="full">{t("toolPermissions.full")}</option>
        </select>
      </FormControl>
    </FormField>
    <ErrorState error={permissions.error} onRetry={permissions.reload} />
  </div>
}

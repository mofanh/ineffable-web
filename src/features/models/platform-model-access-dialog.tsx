import * as React from "react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter, AsyncButton, EmptyState, ErrorState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useEditorGuard } from "@/features/admin-management/use-editor-guard"
import {
  setAdminPlanModelAvailability,
  type AdminModelProfile,
  type AdminPlan,
  type AdminPlanModelAccess,
} from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/use-api-resource"
import { invalidatePlanModelAccess } from "./api/invalidate-model-catalog"
import { ModelAvailabilitySelect, modelAvailability, modelAvailabilityFlags, type ModelAvailability } from "./model-availability"

export function PlatformModelAccessDialog({ profile, plans, access, token, sessionId, trigger, onApplied, onBusyChange, onClose }: {
  profile: AdminModelProfile
  plans: AdminPlan[]
  access: AdminPlanModelAccess[]
  token: string
  sessionId: string | null
  trigger: HTMLButtonElement
  onApplied: (access: AdminPlanModelAccess) => void
  onBusyChange: (busy: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const editor = useEditorGuard(sessionId)
  const [draft, setDraft] = React.useState<Record<string, ModelAvailability>>({})
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState("")
  React.useLayoutEffect(() => {
    if (!saving) return
    onBusyChange(true)
    return () => onBusyChange(false)
  }, [saving, onBusyChange])
  const byPlan = new Map(access.filter(row => row.model_profile_id === profile.id).map(row => [row.plan_id, row]))
  const changes = plans.flatMap(plan => {
    const mode = draft[plan.id]
    return mode && mode !== modelAvailability(byPlan.get(plan.id)) ? [{ plan, mode }] : []
  })

  function close() {
    if (editor.close()) onClose()
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const ownsSession = captureAuthSession(token, sessionId ?? undefined)
    if (!changes.length || !ownsSession() || !editor.startSave()) return
    const isCurrent = editor.capture()
    const completed: string[] = []
    let currentPlan = ""
    setError("")
    setSaving(true)
    try {
      for (const { plan, mode } of changes) {
        currentPlan = plan.display_name
        const result = await setAdminPlanModelAvailability(token, {
          plan_id: plan.id,
          model_profile_id: profile.id,
          ...modelAvailabilityFlags(mode),
        }, sessionId ?? undefined)
        if (!ownsSession()) return
        invalidatePlanModelAccess(sessionId, token, result.access.plan_id)
        invalidateApiResourceCache(["system-plans", sessionId])
        if (!isCurrent()) return
        onApplied(result.access)
        completed.push(currentPlan)
      }
      editor.finishSave()
      close()
    } catch (cause) {
      if (!isCurrent()) return
      const failure = normalizeAppError(cause, { fallbackMessage: t("system.plans.saveFailed") })
      setError(t("system.adminEditor.saveIncomplete", {
        saved: completed.join("、") || t("system.adminEditor.noneSaved"),
        pending: currentPlan,
        reason: failure.message,
      }))
    } finally {
      if (isCurrent()) {
        editor.finishSave()
        setSaving(false)
      }
    }
  }

  const formId = React.useId()
  return (
    <AppDialog
      open
      title={t("modelServices.planPermissions")}
      description={profile.display_name}
      onOpenChange={open => { if (!open) close() }}
      onCloseAutoFocus={event => {
        if (trigger.isConnected) {
          event.preventDefault()
          trigger.focus()
        }
      }}
      footer={<AppDialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={close}>{t("common.cancel")}</Button>
        <AsyncButton type="submit" form={formId} disabled={!changes.length} isLoading={saving}>{t("common.save")}</AsyncButton>
      </AppDialogFooter>}
    >
      <form id={formId} onSubmit={event => void save(event)} className="space-y-3">
        {error && <ErrorState error={error} />}
        {plans.length === 0 ? <EmptyState title={t("modelServices.noActivePlans")} /> : (
          <fieldset disabled={saving} className="min-w-0 divide-y rounded-lg border">
            {plans.map(plan => (
              <div key={plan.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 wrap-anywhere text-sm">{plan.display_name}</span>
                <ModelAvailabilitySelect
                  value={draft[plan.id] ?? modelAvailability(byPlan.get(plan.id))}
                  label={plan.display_name}
                  onChange={mode => setDraft(current => ({ ...current, [plan.id]: mode }))}
                />
              </div>
            ))}
          </fieldset>
        )}
      </form>
    </AppDialog>
  )
}

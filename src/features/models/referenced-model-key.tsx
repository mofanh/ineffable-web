import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  AppDialog, AppDialogFooter, AsyncButton, DataState, ErrorState, FormField, ToggleField,
} from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useEditorGuard } from "@/features/admin-management/use-editor-guard"
import {
  listAdminLlmSecrets, upsertAdminLlmSecret, type AdminLlmSecretReference,
} from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { notify } from "@/lib/app/notifications"
import { invalidateApiResourceCache, useApiResource } from "@/lib/app/use-api-resource"

export type ModelKeyTarget = {
  secretRef: string
  owner: { kind: "service" | "model"; id: string } | null
  trigger: HTMLButtonElement
}

export function ModelKeyReference({ secretRef, disabled, onEdit }: {
  secretRef: string
  disabled?: boolean
  onEdit: (trigger: HTMLButtonElement) => void
}) {
  const { t } = useTranslation()
  const environment = secretRef.startsWith("env:")
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span className="text-muted-foreground">
        {t(environment ? "modelServices.environmentKey" : "modelServices.keyReference")}
      </span>
      <code className="min-w-0 wrap-anywhere">{secretRef}</code>
      {!environment && (
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={event => onEdit(event.currentTarget)}>
          {t("modelServices.manageKeyReference")}
        </Button>
      )}
    </div>
  )
}

export function ReferencedModelKeyDialog({ target, token, sessionId, onBusyChange, onClose }: {
  target: ModelKeyTarget
  token: string
  sessionId: string | null
  onBusyChange: (busy: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const formId = React.useId()
  const editor = useEditorGuard(sessionId)
  const [key, setKey] = React.useState("")
  const [enabled, setEnabled] = React.useState<boolean | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState("")
  const expectedSessionId = sessionId ?? undefined
  const { secretRef, owner, trigger } = target
  const load = React.useCallback(() => listAdminLlmSecrets(token, expectedSessionId), [token, expectedSessionId])
  const snapshot = useApiResource({ load })
  const { available, references, secret } = keyContext(snapshot.data, target)
  const ready = snapshot.state === "success" && !snapshot.error && available
  const active = owner && secret ? secret.status === "active" : true
  const activeDraft = enabled ?? active
  const status = owner && activeDraft === active ? secret?.status ?? "active" : activeDraft ? "active" : "disabled"
  const saveable = ready && (key.trim() !== "" || (secret?.has_secret && activeDraft !== active))

  React.useLayoutEffect(() => {
    if (!saving) return
    onBusyChange(true)
    return () => onBusyChange(false)
  }, [saving, onBusyChange])

  function close() {
    if (editor.close()) onClose()
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const ownsSession = captureAuthSession(token, expectedSessionId)
    if (!saveable || !ownsSession() || !editor.startSave()) return
    const isCurrent = editor.capture()
    setSaving(true)
    setError("")
    try {
      const latest = await load()
      if (!isCurrent() || !ownsSession()) return
      const current = keyContext(latest, target)
      if (!current.available || keyImpact(current) !== keyImpact({ references, secret })) {
        snapshot.setData(latest)
        setError(t("modelServices.keyReferenceChanged"))
        return
      }
      await upsertAdminLlmSecret(token, {
        secret_ref: secretRef,
        secret: key.trim(),
        status,
        metadata_json: secret?.metadata_json ?? {},
      }, expectedSessionId)
      if (!ownsSession()) return
      invalidateApiResourceCache(["model-credential-references", sessionId])
      if (!isCurrent()) return
      notify.success({ title: t("system.secrets.saved") })
      editor.finishSave()
      close()
    } catch {
      if (isCurrent()) setError(t("system.secrets.saveFailedTitle"))
    } finally {
      if (isCurrent()) {
        editor.finishSave()
        setSaving(false)
      }
    }
  }

  return (
    <AppDialog open title={t(owner ? "modelServices.manageKeyReference" : "modelServices.configureKeyReference")} description={secretRef}
      onOpenChange={open => { if (!open) close() }}
      onCloseAutoFocus={event => {
        if (trigger.isConnected) {
          event.preventDefault()
          trigger.focus({ preventScroll: true })
        }
      }}
      footer={(
        <AppDialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={close}>{t("common.cancel")}</Button>
          <AsyncButton type="submit" form={formId} disabled={!saveable} isLoading={saving}>
            {t("system.secrets.form.save")}
          </AsyncButton>
        </AppDialogFooter>
      )}
    >
      {error && <div className="mb-3"><ErrorState error={error} /></div>}
      <DataState state={snapshot.state} error={snapshot.error} onRetry={snapshot.reload}>
        {!available && !owner && active && secret?.status === "active" ? (
          <p className="text-sm text-muted-foreground">{t("modelServices.keyReferenceReady")}</p>
        ) : !available ? (
          <ErrorState error={t(owner ? "modelServices.keyReferenceUnavailable" : "modelServices.keyAlreadyConfigured")}
            onRetry={owner ? snapshot.reload : undefined} />
        ) : (
          <form id={formId} onSubmit={event => void save(event)}>
            <fieldset disabled={saving || !ready} className="min-w-0 space-y-4">
              {references.length > 0 && <KeyReferences references={references} />}
              <FormField label={t("system.secrets.form.value")}>
                <FormControl><Input type="password" autoComplete="new-password" required={!secret?.has_secret}
                  placeholder={secret?.has_secret ? t("modelServices.keepKey") : undefined}
                  value={key} onChange={event => setKey(event.target.value)} /></FormControl>
              </FormField>
              {owner && <ToggleField label={t("modelServices.keyEnabled")} checked={activeDraft} disabled={saving || !ready}
                onCheckedChange={setEnabled} />}
            </fieldset>
          </form>
        )}
      </DataState>
    </AppDialog>
  )
}

function keyContext(snapshot: Awaited<ReturnType<typeof listAdminLlmSecrets>> | null, target: ModelKeyTarget) {
  const { owner, secretRef } = target
  const references = snapshot?.references.filter(item => item.secret_ref === secretRef) ?? []
  const secret = snapshot?.secrets.find(item => item.secret_ref === secretRef)
  const available = !secretRef.startsWith("env:") && (owner
    ? references.some(item => owner.kind === "service"
      ? item.service_id === owner.id
      : item.service_id === null && item.model_profile_id === owner.id)
    : !secret?.has_secret)
  return { available, references, secret }
}

function keyOwners(references: AdminLlmSecretReference[]) {
  const owners = new Map<string, string>()
  for (const item of references) {
    if (item.service_id) owners.set(`service:${item.service_id}`, item.service_name ?? item.service_id)
    else if (item.model_profile_id) owners.set(`model:${item.model_profile_id}`, item.model_name ?? item.model_profile_id)
  }
  return [...owners].sort(([a], [b]) => a.localeCompare(b))
}

function keyImpact({ references, secret }: Pick<ReturnType<typeof keyContext>, "references" | "secret">) {
  return JSON.stringify([keyOwners(references), secret?.has_secret, secret?.status, secret?.rotated_at, secret?.metadata_json])
}

function KeyReferences({ references }: { references: AdminLlmSecretReference[] }) {
  const { t } = useTranslation()
  return (
    <div className="rounded-lg border p-3 text-sm">
      <p className="font-medium">{t("modelServices.keyReferenceImpact")}</p>
      <ul className="mt-1 space-y-1 text-muted-foreground">
        {keyOwners(references).map(([id, name]) => <li key={id} className="wrap-anywhere">{name}</li>)}
      </ul>
    </div>
  )
}

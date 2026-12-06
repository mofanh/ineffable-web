import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  AppDialog, AppDialogFooter, AppDisclosureSection, AppFieldGrid,
  AsyncButton, DataState, ErrorState, FormField, ToggleField,
} from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { invalidatePlanAccessReads, isWriteOutcomeUnknown } from "@/features/admin-management/editor-requests"
import { useEditorGuard } from "@/features/admin-management/use-editor-guard"
import {
  createAdminModelProfile, deleteAdminModelProfile, getAdminModelProfile, listAdminLlmSecrets, updateAdminModelProfile,
  type AdminModelProfile, type AdminModelProfilePayload,
} from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import { invalidateApiResourceCache, useApiResource } from "@/lib/app/use-api-resource"
import { invalidateModelCatalog } from "./api/invalidate-model-catalog"
import { ImageModelFields } from "./image-model-fields"
import { emptyModel } from "./model-profile-defaults"
import { ReferencedModelKeyDialog, type ModelKeyTarget } from "./referenced-model-key"

function profileDraft(profile: AdminModelProfile): AdminModelProfilePayload {
  const { default_max_tokens, max_output_tokens } = profile
  const outputLimit = max_output_tokens ?? default_max_tokens ?? null
  return {
    display_name: profile.display_name,
    endpoint_kind: profile.endpoint_kind,
    upstream_model_name: profile.upstream_model_name,
    upstream_base_url: profile.upstream_base_url ?? "",
    upstream_api_key_ref: profile.service ? null : profile.upstream_api_key_ref ?? null,
    default_temperature: profile.default_temperature ?? null,
    default_top_p: profile.default_top_p ?? null,
    default_frequency_penalty: profile.default_frequency_penalty ?? null,
    default_presence_penalty: profile.default_presence_penalty ?? null,
    context_window_tokens: profile.context_window_tokens ?? null,
    max_output_tokens: outputLimit != null && default_max_tokens != null
      ? Math.min(outputLimit, default_max_tokens)
      : outputLimit,
    supports_tool_calls: profile.supports_tool_calls,
    supports_reasoning: profile.supports_reasoning,
    supports_vision: profile.supports_vision,
    supports_json_schema: profile.supports_json_schema,
    usage_multiplier: profile.usage_multiplier,
    enabled: profile.enabled,
    sort_order: profile.sort_order,
    metadata_json: profile.metadata_json,
  }
}

export type ModelProfileRoute = Pick<AdminModelProfilePayload, "endpoint_kind" | "upstream_base_url">

export function ModelProfileEditor({ profile, initialRoute, token, sessionId, trigger, onBusyChange, onClose }: {
  profile: AdminModelProfile | null
  initialRoute?: ModelProfileRoute
  token: string
  sessionId: string | null
  trigger: HTMLButtonElement | null
  onBusyChange: (busy: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const formId = React.useId()
  const editor = useEditorGuard(sessionId)
  const [draft, setDraft] = React.useState<AdminModelProfilePayload | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [unknownCreate, setUnknownCreate] = React.useState(false)
  const [keyTarget, setKeyTarget] = React.useState<ModelKeyTarget | null>(null)
  const [error, setError] = React.useState("")
  const targetId = profile?.id
  const serviceId = profile?.service?.id
  const expectedSessionId = sessionId ?? undefined
  const load = React.useCallback(async () => {
    const { profile: current } = await getAdminModelProfile(token, targetId!, expectedSessionId)
    if (current.id !== targetId || current.archived_at || current.service?.id !== serviceId) {
      throw new Error(t("modelServices.modelUnavailable"))
    }
    return current
  }, [token, targetId, expectedSessionId, serviceId, t])
  const detail = useApiResource({ enabled: Boolean(targetId), load })
  const creatingImage = !profile && initialRoute?.endpoint_kind === "openai_images"
  const baseline = profile
    ? (detail.data ? profileDraft(detail.data) : null)
    : { ...emptyModel, ...initialRoute, supports_tool_calls: !creatingImage }
  const model = draft ?? baseline
  const ready = model !== null && (!profile || (detail.state === "success" && !detail.error))
  const managed = serviceId !== undefined
  const keyRef = model?.upstream_api_key_ref?.trim()
  const rawKey = Boolean(keyRef && (/^(sk[-_]|bearer )/i.test(keyRef) ||
    (new TextEncoder().encode(keyRef).length >= 48 && !/[:/ ]/.test(keyRef))))
  const newNamedRef = !managed && keyRef && !keyRef.startsWith("env:") &&
    keyRef !== baseline?.upstream_api_key_ref?.trim() ? keyRef : null
  React.useLayoutEffect(() => {
    if (!saving) return
    onBusyChange(true)
    return () => onBusyChange(false)
  }, [saving, onBusyChange])

  function close() {
    if (!keyTarget && editor.close()) onClose()
  }

  function refreshProfiles() {
    invalidatePlanAccessReads(sessionId)
    for (const key of ["platform-model-profiles", "platform-model-settings", "system-plans", "model-credential-references", "system-model-usage"]) {
      invalidateApiResourceCache([key, sessionId])
    }
    invalidateModelCatalog(sessionId, token)
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || unknownCreate || keyTarget || !model) return
    if (rawKey) {
      setError(t("system.models.rawKeyValidation"))
      return
    }
    const invalidLimit = [model.max_output_tokens, model.context_window_tokens]
      .some(value => value != null && (!Number.isInteger(value) || value <= 0))
    if (invalidLimit) {
      setError(t("system.models.outputValidation"))
      return
    }
    await mutate(
      async isCurrent => {
        if (newNamedRef) {
          const keys = await listAdminLlmSecrets(token, expectedSessionId).catch(() => null)
          if (!isCurrent()) return null
          if (!keys || !keys.secrets.some(key => key.secret_ref === newNamedRef && key.has_secret && key.status === "active")) {
            setError(t(keys ? "modelServices.configureKeyBeforeSave" : "system.secrets.loadFailed"))
            return null
          }
        }
        return targetId
          ? updateAdminModelProfile(token, targetId, model, expectedSessionId)
          : createAdminModelProfile(token, model, expectedSessionId)
      },
      t("system.models.saved"),
      t("system.models.saveFailedTitle"),
      !targetId,
    )
  }

  async function archive() {
    if (!targetId || managed || !ready) return
    const isCurrent = editor.capture()
    const confirmed = await confirm({
      title: t("system.models.deleteTitle", { name: detail.data?.display_name }),
      description: t("system.models.deleteDescription"),
      confirmLabel: t("system.models.deleteConfirm"),
      variant: "destructive",
    })
    if (!isCurrent() || !confirmed) return
    await mutate(
      () => deleteAdminModelProfile(token, targetId, expectedSessionId),
      t("system.models.deleted"),
      t("system.models.deleteFailedTitle"),
    )
  }

  async function mutate(
    operation: (isCurrent: () => boolean) => Promise<{ profile: AdminModelProfile } | null>,
    success: string,
    fallback: string,
    creating = false,
  ) {
    const ownsSession = captureAuthSession(token, expectedSessionId)
    if (!ownsSession() || !editor.startSave()) return
    const isCurrent = editor.capture()
    setSaving(true)
    setError("")
    try {
      const result = await operation(() => isCurrent() && ownsSession())
      if (!result || !ownsSession()) return
      refreshProfiles()
      if (!isCurrent()) return
      notify.success({ title: success, description: result.profile.display_name })
      editor.finishSave()
      close()
    } catch (cause) {
      if (!isCurrent()) return
      const failure = normalizeAppError(cause, { fallbackMessage: fallback })
      if (creating && isWriteOutcomeUnknown(failure)) {
        setUnknownCreate(true)
        refreshProfiles()
        setError(t("modelServices.unknownModelCreate"))
      } else {
        setError(failure.message)
      }
    } finally {
      if (isCurrent()) {
        editor.finishSave()
        setSaving(false)
      }
    }
  }

  const disabled = saving || unknownCreate || !ready || Boolean(keyTarget)
  return (
    <>
      <AppDialog
        open
        title={t(creatingImage ? "modelServices.addImageModel" : profile ? "system.models.editTitle" : "system.models.addTitle")}
        description={profile?.display_name}
        onOpenChange={open => { if (!open) close() }}
        onCloseAutoFocus={event => {
          if (trigger?.isConnected) {
            event.preventDefault()
            trigger.focus({ preventScroll: true })
          }
        }}
        footer={(
          <AppDialogFooter>
            {profile && !managed && (
              <Button type="button" variant="ghost" className="mr-auto text-destructive" disabled={disabled} onClick={() => void archive()}>
                {t("system.models.delete")}
              </Button>
            )}
            <Button type="button" variant="outline" disabled={saving} onClick={close}>{t("common.cancel")}</Button>
            <AsyncButton type="submit" form={formId} disabled={disabled} isLoading={saving}>
              {t("system.models.form.save")}
            </AsyncButton>
          </AppDialogFooter>
        )}
      >
        {error && <div className="mb-3"><ErrorState error={error} /></div>}
        <DataState state={profile ? detail.state : "success"} error={detail.error} onRetry={detail.reload}>
          {model && (
            <form id={formId} onSubmit={event => void save(event)}>
              <ModelProfileFields model={model} disabled={disabled} managed={managed} creatingImage={creatingImage}
                keySetup={newNamedRef && !rawKey ? (
                  <Button type="button" variant="outline" size="sm" className="mt-2"
                    onClick={event => setKeyTarget({ secretRef: newNamedRef, owner: null, trigger: event.currentTarget })}>
                    {t("modelServices.configureKeyReference")}
                  </Button>
                ) : undefined}
                onChange={update => setDraft(current => update(current ?? model))} />
            </form>
          )}
        </DataState>
      </AppDialog>
      {keyTarget && <ReferencedModelKeyDialog target={keyTarget} token={token} sessionId={sessionId}
        onBusyChange={onBusyChange} onClose={() => setKeyTarget(null)} />}
    </>
  )
}

function ModelProfileFields({ model, managed, creatingImage, disabled, keySetup, onChange }: {
  model: AdminModelProfilePayload
  managed: boolean
  creatingImage: boolean
  disabled: boolean
  keySetup?: React.ReactNode
  onChange: (update: (current: AdminModelProfilePayload) => AdminModelProfilePayload) => void
}) {
  const { t } = useTranslation()
  function setField<K extends keyof AdminModelProfilePayload>(key: K, value: AdminModelProfilePayload[K]) {
    onChange(current => ({ ...current, [key]: value }))
  }
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <AppFieldGrid>
        {!managed && (
          <FormField label={t("system.models.form.displayName")}>
            <FormControl><Input value={model.display_name} onChange={event => setField("display_name", event.target.value)} /></FormControl>
          </FormField>
        )}
        <FormField label={t("system.models.form.upstreamModel")}>
          <FormControl><Input required disabled={managed} value={model.upstream_model_name}
            onChange={event => setField("upstream_model_name", event.target.value)} /></FormControl>
        </FormField>
        {!managed && (
          <>
            <FormField label="Base URL">
              <FormControl><Input required type="url" value={model.upstream_base_url}
                onChange={event => setField("upstream_base_url", event.target.value)} /></FormControl>
            </FormField>
            <FormField label={t("modelServices.protocol")}>
              <FormControl><Input required readOnly={creatingImage} value={model.endpoint_kind}
                onChange={event => setField("endpoint_kind", event.target.value)} /></FormControl>
            </FormField>
            <div className="min-w-0">
              <FormField label={t("system.models.form.keyRef")} description={t("modelServices.manualKeyHint")}>
                <FormControl><Input value={model.upstream_api_key_ref ?? ""} placeholder={t("system.models.form.keyPlaceholder")}
                  onChange={event => setField("upstream_api_key_ref", event.target.value || null)} /></FormControl>
              </FormField>
              {keySetup}
            </div>
            <ToggleField label={t("system.models.form.enable")} checked={model.enabled} onCheckedChange={value => setField("enabled", value)} />
          </>
        )}
        {!creatingImage && !managed && (
          <>
            <FormField label={t("system.models.form.context")}>
              <FormControl><Input type="number" min={1} value={model.context_window_tokens ?? ""} placeholder={t("system.models.defaultValue")}
                onChange={event => setField("context_window_tokens", numberOrNull(event.target.value))} /></FormControl>
            </FormField>
            <FormField label={t("system.models.form.maxOutput")}>
              <FormControl><Input type="number" min={1} value={model.max_output_tokens ?? ""} placeholder={t("system.models.defaultValue")}
                onChange={event => setField("max_output_tokens", numberOrNull(event.target.value))} /></FormControl>
            </FormField>
          </>
        )}
      </AppFieldGrid>
      {!creatingImage && (
        <AppFieldGrid columns={2}>
          {([
            ["supports_tool_calls", "tool"],
            ["supports_reasoning", "reasoning"],
            ["supports_vision", "vision"],
            ["supports_json_schema", "json"],
          ] as const).filter(([field]) => !managed || (field !== "supports_vision" && field !== "supports_reasoning")).map(([field, label]) => (
            <ToggleField key={field} disabled={disabled} label={t(`system.models.capabilities.${label}`)}
              checked={model[field]} onCheckedChange={value => setField(field, value)} />
          ))}
        </AppFieldGrid>
      )}
      <AppDisclosureSection title={t("system.models.form.advanced")} defaultOpen={false}>
        <AppFieldGrid>
          {!creatingImage && ([
            ["default_temperature", "Temperature"],
            ["default_top_p", "Top P"],
            ["default_frequency_penalty", "Frequency penalty"],
            ["default_presence_penalty", "Presence penalty"],
          ] as const).map(([field, label]) => (
            <FormField key={field} label={label}>
              <FormControl><Input type="number" step="any" value={model[field] ?? ""} placeholder={t("system.models.defaultValue")}
                onChange={event => setField(field, numberOrNull(event.target.value))} /></FormControl>
            </FormField>
          ))}
          <FormField label={t("system.models.form.multiplier")}>
            <FormControl><Input type="number" step="0.01" min={0} value={model.usage_multiplier}
              onChange={event => setField("usage_multiplier", numberOrNull(event.target.value) ?? 1)} /></FormControl>
          </FormField>
          <FormField label={t("system.models.form.sort")}>
            <FormControl><Input type="number" value={model.sort_order}
              onChange={event => setField("sort_order", numberOrNull(event.target.value) ?? 0)} /></FormControl>
          </FormField>
        </AppFieldGrid>
      </AppDisclosureSection>
      <ImageModelFields model={model} disabled={disabled} onChange={onChange} />
    </fieldset>
  )
}

function numberOrNull(value: string) {
  return value === "" ? null : Number(value)
}

import * as React from "react"
import { useTranslation } from "react-i18next"
import { Box, Folder } from "lucide-react"
import { FormField, FormSection, ErrorState, StatusBadge, ToggleField } from "@/components/app"
import { ComposerSingleSelect } from "@/features/chat/components/composer-single-select"
import { ModelProfileSelect } from "./model-profile-select"
import { CapabilityExposurePicker } from "@/features/chat/components/capability-exposure-picker"
import { useApiResource } from "@/lib/app/use-api-resource"
import { sandboxEnvironmentChoices } from "@/lib/app/sandbox-environments"
import { usePackageToolRevision } from "@/features/plugins/workbench-plugin-api"
import { getCapabilityExposureDraft, listConversationCapabilityCatalog, listModelProfiles, listSandboxWorkspaceEnvironments, listWorkspaces, type AutomationRuntimeConfig } from "@/lib/api/api-client"

export function RuntimeConfigurationFields({ accessToken, conversationId, value, onChange, title, description, allowWorkspaceBinding = true, allowSandboxRequirement = false }: {
  allowWorkspaceBinding?: boolean
  allowSandboxRequirement?: boolean
  title?: string
  description?: string
  accessToken: string
  conversationId: string
  value: AutomationRuntimeConfig
  onChange: (value: AutomationRuntimeConfig) => void
}) {
  const { t } = useTranslation()
  const packageToolRevision = usePackageToolRevision()
  const choices = useApiResource({
    cacheKey: ["automation-runtime-choices", accessToken, allowWorkspaceBinding],
    load: React.useCallback(async () => {
      const [models, workspaces, policy] = await Promise.all([
        listModelProfiles(accessToken), allowWorkspaceBinding ? listWorkspaces(accessToken) : Promise.resolve({ workspaces: [] }), getCapabilityExposureDraft(accessToken),
      ])
      return { models: models.profiles, workspaces: workspaces.workspaces, policy: policy.capability_exposure_policy.policy }
    }, [accessToken, allowWorkspaceBinding]),
    errorMessage: t("automation.runtime.loadFailed"),
  })
  const environments = useApiResource({
    cacheKey: ["automation-environments", accessToken, value.workspace_id],
    load: React.useCallback(() => listSandboxWorkspaceEnvironments(accessToken, value.workspace_id), [accessToken, value.workspace_id]),
    errorMessage: t("automation.runtime.loadFailed"),
  })
  const catalog = useApiResource({
    enabled: value.capability_exposure.mode === "custom",
    cacheKey: ["automation-capabilities", accessToken, conversationId, value.workspace_id, value.sandbox?.environment_id, value.model_profile_id, packageToolRevision],
    staleTime: 0,
    load: React.useCallback(() => listConversationCapabilityCatalog(accessToken, conversationId || null, value.sandbox?.environment_id, value.workspace_id, value.model_profile_id), [accessToken, conversationId, value.sandbox?.environment_id, value.workspace_id, value.model_profile_id]),
    errorMessage: t("automation.runtime.loadFailed"),
  })
  const workspaceOptions = [{ value: "__none__", label: t("automation.runtime.none") }, ...(choices.data?.workspaces.map((w) => ({ value: w.id, label: w.name })) ?? [])]
  if (value.workspace_id && !workspaceOptions.some((w) => w.value === value.workspace_id)) {
    workspaceOptions.push({ value: value.workspace_id, label: t("automation.runtime.unavailable", { name: value.workspace_id }) })
  }
  const sandbox = value.sandbox
  const machines = sandboxEnvironmentChoices(environments.data)
  const selected = machines.find(env => env.environmentId === sandbox?.environment_id)
  const sandboxOptions = [{ value: "__none__", label: t("automation.runtime.none") }, ...machines.map(env => ({
    value: env.environmentId,
    label: env.label,
    disabled: env.availability === "unavailable",
    searchOnly: Boolean(env.inactiveLastSeen),
    supportingContent: <><StatusBadge status={env.availability} label={t(`sandboxMachine.${env.availability}`)} />{env.inactiveLastSeen}</>,
  }))]
  if (sandbox && !selected) {
    sandboxOptions.push({ value: sandbox.environment_id, disabled: true, label: t(environments.data ? "sandboxMachine.unavailable" : "chat.composer.sandboxUnconfirmed") })
  }
  return <FormSection title={title ?? t("automation.runtime.title")} description={description ?? t("automation.runtime.description")}>
    {choices.error ? <ErrorState error={choices.error.message} onRetry={choices.reload} /> : null}
    {environments.error ? <ErrorState error={environments.error.message} onRetry={environments.reload} /> : null}
    <FormField label={t("chat.composer.modelPickerLabel")}>
      <ModelProfileSelect
        value={value.model_profile_id}
        profiles={choices.data?.models ?? []}
        loaded={choices.data !== null}
        loading={choices.isLoading || choices.isRefreshing}
        unavailableLabel={t("automation.runtime.unavailable", { name: value.model_profile_id })}
        onValueChange={(model_profile_id) => onChange({ ...value, model_profile_id })}
      />
    </FormField>
    {allowWorkspaceBinding && <FormField label={t("automation.runtime.workspace")}>
      <ComposerSingleSelect value={value.workspace_id ?? "__none__"} options={workspaceOptions} icon={<Folder className="size-4" />} label={t("automation.runtime.workspace")} placeholder={t("automation.runtime.none")} emptyLabel={t("automation.runtime.none")} onValueChange={(workspace) => onChange({ ...value, workspace_id: workspace === "__none__" ? null : workspace, sandbox: null })} />
    </FormField>}
    <FormField label={t("chat.composer.sandboxPickerLabel")}>
      <ComposerSingleSelect value={sandbox?.environment_id ?? "__none__"} options={sandboxOptions} icon={<Box className="size-4" />} label={t("chat.composer.sandboxPickerLabel")} placeholder={t("automation.runtime.none")} emptyLabel={t("chat.composer.noMatchingSandboxes")} searchPlaceholder={t("chat.composer.sandboxSearch")}
        onOpenChange={open => { if (open) void environments.reload() }}
        onValueChange={environment_id => onChange({ ...value, sandbox: environment_id === "__none__" ? null : { ...sandbox, environment_id } })} />
    </FormField>
    {allowSandboxRequirement && sandbox && <div className="space-y-1.5">
      <ToggleField label={t("sandboxMachine.requireOnline")} checked={sandbox.required === true}
        onCheckedChange={required => onChange({ ...value, sandbox: { ...sandbox, required } })} />
      <p className="text-xs leading-relaxed text-muted-foreground">{t(sandbox.required ? "sandboxMachine.requiredHint" : "sandboxMachine.preferredHint")}</p>
      {environments.data && selected?.availability !== "ready" && <p className="text-xs text-amber-700 dark:text-amber-400" role="status">
        {t(selected?.availability === "offline" ? "sandboxMachine.offline" : "sandboxMachine.checkAccess")}
      </p>}
    </div>}
    <FormField label={t("chat.composer.capabilityModeLabel")}>
      <CapabilityExposurePicker capabilityExposureSelection={value.capability_exposure} capabilityExposurePolicy={choices.data?.policy ?? null} capabilityExposureDraftStatus={choices.state === "error" ? "error" : choices.data ? "ready" : "loading"} capabilityCatalog={catalog.data?.items ?? []} capabilitySkills={catalog.data?.skills} capabilityCatalogStatus={catalog.state === "error" ? "error" : catalog.data ? "ready" : "loading"} onCapabilityCatalogRefresh={catalog.reload} onCapabilityExposureDraftRefresh={choices.reload} onCapabilityExposureChange={(capability_exposure) => onChange({ ...value, capability_exposure })} />
    </FormField>
  </FormSection>
}

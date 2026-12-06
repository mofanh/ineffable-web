import * as React from "react";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { DataState, ErrorState } from "@/components/app";
import { Button } from "@/components/ui/button";
import { invalidatePlanAccessReads } from "@/features/admin-management/editor-requests";
import { useAuthSession } from "@/features/auth/app-session";
import { listAdminLlmSecrets, listAdminModelProfiles, listAdminPlans, listAdminPlatformModelAccess, type AdminModelProfile, type AdminPlanModelAccess } from "@/lib/api/api-client";
import { captureAuthSession } from "@/lib/api/auth-session-runtime";
import { normalizeAppError } from "@/lib/app/api-errors";
import { confirm } from "@/lib/app/confirm";
import { invalidateApiResourceCache, useApiResource } from "@/lib/app/use-api-resource";
import { cn } from "@/lib/utils";
import { invalidateModelCatalog } from "./api/invalidate-model-catalog";
import { configureModelService, listModelServices, previewModelService, type ConfigureService, type ModelService, type PreviewModelService, type ServiceScope } from "./api/model-services";
import { ModelProfileEditor, type ModelProfileRoute } from "./model-profile-editor";
import { draftFor, editedModel, providerConnection, providerRoute, providerSelection, type ProviderDraft, type ProviderModelSelection } from "./model-provider-draft";
import { ProviderEditor } from "./model-provider-editor";
import { PlatformModelAccessDialog } from "./platform-model-access-dialog";
import { MAX_ENABLED_MODELS } from "./provider-model-catalog";
import { ProviderModelPicker } from "./provider-model-picker";
import { ModelKeyReference, ReferencedModelKeyDialog, type ModelKeyTarget } from "./referenced-model-key";

type ServiceRequest = ConfigureService | { action: "preview"; connection: PreviewModelService; restore: boolean };
type Feedback = {
  area: "list" | "connection" | "picker";
  tone: "error" | "status";
  message: string;
};

type ProfileEditorTarget = {
  profile: AdminModelProfile | null;
  trigger: HTMLButtonElement | null;
  initialRoute?: ModelProfileRoute;
};

export function ModelServiceManager({ scope, requestedModelId, onBusyChange }: {
  scope: ServiceScope;
  requestedModelId?: string | null;
  onBusyChange: (busy: boolean) => void;
}) {
  const { accessToken, currentSessionId, currentUser } = useAuthSession();
  if (!accessToken || (scope === "platform" && currentUser?.role !== "admin")) return null;
  return (
    <Manager
      key={JSON.stringify([scope, currentSessionId])}
      scope={scope}
      requestedModelId={requestedModelId}
      token={accessToken}
      sessionId={currentSessionId}
      onBusyChange={onBusyChange}
    />
  );
}

function Manager({ scope, token, sessionId, requestedModelId, onBusyChange }: {
  scope: ServiceScope;
  token: string;
  sessionId: string | null;
  requestedModelId?: string | null;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = React.useState<ProviderDraft | null>(null);
  const [picker, setPicker] = React.useState<ProviderModelSelection | null>(null);
  const [pending, setPending] = React.useState<ServiceRequest["action"] | "restore" | null>(null);
  const [feedback, setFeedback] = React.useState<Feedback | null>(null);
  const [expandedServiceId, setExpandedServiceId] = React.useState<string | null>(null);
  const [permissions, setPermissions] = React.useState<{ profile: AdminModelProfile; trigger: HTMLButtonElement } | null>(null);
  const [profileEditor, setProfileEditor] = React.useState<ProfileEditorTarget | null>(null);
  const [keyEditor, setKeyEditor] = React.useState<ModelKeyTarget | null>(null);
  const mounted = React.useRef(false);
  const openedModelLink = React.useRef<string | null>(null);
  const inFlight = React.useRef(false);
  const editorTrigger = React.useRef<HTMLButtonElement | null>(null);
  const removeTrigger = React.useRef<HTMLButtonElement | null>(null);
  const addButton = React.useRef<HTMLButtonElement>(null);
  const pickerTrigger = React.useRef<HTMLButtonElement | null>(null);
  const editorId = React.useId();
  const load = React.useCallback(
    () => listModelServices(scope, token, sessionId ?? undefined),
    [scope, token, sessionId],
  );
  const resource = useApiResource({ cacheKey: ["model-services", scope, sessionId], load });
  const loadPlans = React.useCallback(() => listAdminPlans(token), [token]);
  const plans = useApiResource({
    enabled: scope === "platform" && Boolean(picker || expandedServiceId),
    cacheKey: ["model-service-plans", sessionId],
    load: loadPlans,
  });
  const loadPlatformModels = React.useCallback(
    () => listAdminModelProfiles(token, sessionId ?? undefined),
    [token, sessionId],
  );
  const platformModels = useApiResource({
    enabled: scope === "platform",
    cacheKey: ["platform-model-profiles", sessionId],
    load: loadPlatformModels,
  });
  const openModelLink = React.useEffectEvent((id: string) => {
    const profile = platformModels.data?.profiles.find(item => item.id === id && !item.archived_at);
    if (!profile) {
      setFeedback({ area: "list", tone: "error", message: t("modelServices.modelUnavailable") });
      return;
    }
    if (profile.service) setExpandedServiceId(profile.service.id);
    setProfileEditor({ profile, trigger: null });
  });
  React.useEffect(() => {
    if (!requestedModelId || openedModelLink.current === requestedModelId ||
      platformModels.state !== "success" || platformModels.error) return;
    openedModelLink.current = requestedModelId;
    openModelLink(requestedModelId);
  }, [requestedModelId, platformModels.state, platformModels.error]);
  const loadAccess = React.useCallback(
    () => listAdminPlatformModelAccess(token, sessionId ?? undefined),
    [token, sessionId],
  );
  const platformAccess = useApiResource({
    enabled: scope === "platform" && expandedServiceId !== null,
    cacheKey: ["platform-model-settings", sessionId],
    load: loadAccess,
  });
  const loadReferences = React.useCallback(
    () => listAdminLlmSecrets(token, sessionId ?? undefined),
    [token, sessionId],
  );
  const credentialReferences = useApiResource({
    enabled: scope === "platform" && Boolean(draft?.service),
    cacheKey: ["model-credential-references", sessionId],
    load: loadReferences,
  });
  const draftServiceId = draft?.service?.id;
  const referencedKey = draftServiceId
    ? credentialReferences.data?.references.find(item => item.service_id === draftServiceId)?.secret_ref
    : undefined;
  const keyReferenceReady = scope !== "platform" || !draftServiceId ||
    (credentialReferences.state === "success" && !credentialReferences.error);
  const activePlans = (plans.data?.plans ?? []).filter(plan => plan.enabled && !plan.archived_at);
  const modelAccessReady = platformModels.state === "success" && !platformModels.error
    && platformAccess.state === "success" && !platformAccess.error && plans.state === "success" && !plans.error;
  const { profilesByService, independentProfiles } = React.useMemo(() => {
    const services = new Map<string, Map<string, AdminModelProfile>>();
    const independentProfiles: AdminModelProfile[] = [];
    for (const profile of platformModels.data?.profiles ?? []) {
      if (profile.archived_at) continue;
      if (!profile.service) {
        independentProfiles.push(profile);
        continue;
      }
      const profiles = services.get(profile.service.id) ?? new Map<string, AdminModelProfile>();
      profiles.set(profile.upstream_model_name, profile);
      services.set(profile.service.id, profiles);
    }
    return { profilesByService: services, independentProfiles };
  }, [platformModels.data]);
  const openPlansByModel = new Map<string, string[]>();
  const activePlanNames = new Map(activePlans.map(plan => [plan.id, plan.display_name]));
  for (const row of platformAccess.data?.access ?? []) {
    const name = activePlanNames.get(row.plan_id);
    if (!row.visible || !row.usable || !name) continue;
    const names = openPlansByModel.get(row.model_profile_id) ?? [];
    names.push(name);
    openPlansByModel.set(row.model_profile_id, names);
  }

  const working = pending !== null;
  const writable = resource.state === "success" && !resource.error;
  const services = resource.data?.services ?? [];
  const adding = draft?.service === null;

  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (inFlight.current) onBusyChange(false);
    };
  }, [onBusyChange]);

  React.useLayoutEffect(() => {
    if (working) return;
    if (!draft && editorTrigger.current) {
      const trigger = editorTrigger.current;
      editorTrigger.current = null;
      (trigger.isConnected ? trigger : addButton.current)?.focus({ preventScroll: true });
    }
    if (removeTrigger.current) {
      const trigger = removeTrigger.current;
      removeTrigger.current = null;
      (trigger.isConnected ? trigger : addButton.current)?.focus({ preventScroll: true });
    }
  }, [draft, working]);

  function openEditor(service: ModelService | null, trigger: HTMLButtonElement) {
    if (inFlight.current) return;
    editorTrigger.current = trigger;
    setPicker(null);
    setDraft(draftFor(service));
    setFeedback(null);
  }

  function closeEditor() {
    if (inFlight.current) return;
    setDraft(null);
    setPicker(null);
    setFeedback(null);
  }

  function closePicker() {
    if (inFlight.current) return;
    setPicker(null);
    if (feedback?.area === "picker") setFeedback(null);
  }

  function addImageModel(trigger: HTMLButtonElement) {
    if (!draft || scope !== "platform") return;
    setProfileEditor({
      profile: null, trigger, initialRoute: { endpoint_kind: "openai_images", upstream_base_url: "" },
    });
  }

  async function run(action: ServiceRequest) {
    if (inFlight.current || !writable) return;
    const ownsSession = captureAuthSession(token, sessionId ?? undefined);
    if (!ownsSession()) return;
    const area = action.action === "remove" ? "list" : picker ? "picker" : "connection";
    inFlight.current = true;
    onBusyChange(true);
    setPending(action.action === "preview" && action.restore ? "restore" : action.action);
    setFeedback(null);
    try {
      if (action.action === "preview") {
        if (!draft) return;
        const { candidates } = await previewModelService(scope, token, action.connection, sessionId ?? undefined);
        if (!mounted.current || !ownsSession()) return;
        const selection = picker ?? providerSelection(draft);
        if (action.restore) {
          const defaults = new Map(candidates.map(model => [model.id, model]));
          const models = selection.candidates.map(model => {
            const original = defaults.get(model.id);
            if (!selection.models.has(model.id) || !original) return model;
            const incoming = original.details;
            return {
              ...original,
              name: original.name ?? model.name,
              details: incoming ? {
                context_window_tokens: incoming.context_window_tokens ?? model.details?.context_window_tokens ?? null,
                max_output_tokens: incoming.max_output_tokens ?? model.details?.max_output_tokens ?? null,
                supports_vision: incoming.supports_vision ?? model.details?.supports_vision ?? null,
              } : model.details,
              inherit_reasoning: Boolean(model.reasoning || model.inherit_reasoning),
            };
          });
          setDraft({
            ...draft,
            selection: { ...selection, candidates: models, route: providerRoute(draft.protocol, draft.base) },
          });
          return;
        }
        const previous = new Map(selection.candidates.map(model => [model.id, model]));
        // Keep selected IDs even when the provider stops advertising them.
        const catalog = new Map(selection.candidates.filter(model => selection.models.has(model.id)).map(model => [model.id, model]));
        for (const model of candidates) {
          catalog.set(model.id, { ...model, ...previous.get(model.id), catalog_reasoning: model.catalog_reasoning });
        }
        const firstImport = !picker && selection.models.size === 0 && catalog.size <= MAX_ENABLED_MODELS;
        setPicker({
          candidates: [...catalog.values()],
          models: firstImport ? new Set(catalog.keys()) : selection.models,
          planId: selection.planId,
        });
        return;
      }
      const { id, service } = await configureModelService(scope, token, action, sessionId ?? undefined);
      if (!ownsSession()) return;
      invalidateModelCatalog(sessionId, token);
      if (scope === "platform") {
        invalidateApiResourceCache(["system-model-usage", sessionId]);
        invalidateApiResourceCache(["platform-model-profiles", sessionId]);
        invalidateApiResourceCache(["platform-model-settings", sessionId]);
        invalidatePlanAccessReads(sessionId);
        invalidateApiResourceCache(["system-plans", sessionId]);
        invalidateApiResourceCache(["model-credential-references", sessionId]);
      }
      if (!mounted.current) {
        invalidateApiResourceCache(["model-services", scope, sessionId]);
        return;
      }
      const target = id ?? ("id" in action ? action.id : null);
      resource.setData((current) => {
        const items = current?.services ?? [];
        const existing = items.some(item => item.id === target);
        return {
          services: existing
            ? items.flatMap(item => item.id === target ? (service ? [service] : []) : [item])
            : service ? [...items, service] : items,
        };
      });

      if (action.action === "remove") {
        if (draft?.service?.id === target) setDraft(null);
        if (expandedServiceId === target) setExpandedServiceId(null);
        const removed = services.find(item => item.id === target);
        if (removed) setFeedback({ area: "list", tone: "status", message: t("modelServices.removed", { name: removed.name }) });
        return;
      }
      if (!service) return;
      setDraft(null);
      setExpandedServiceId(service.id);
      setFeedback({ area: "list", tone: "status", message: t("modelServices.saved", { name: service.name }) });
    } catch (cause) {
      if (!mounted.current || !ownsSession()) return;
      const failure = normalizeAppError(cause, { fallbackMessage: t("modelServices.failed") });
      setFeedback({ area, tone: "error", message: failure.message });
      if (failure.status === 409 || failure.status === 404) {
        const current = await resource.reload();
        const serviceId = action.action === "preview" ? action.connection.target?.id : "id" in action ? action.id : undefined;
        if (!mounted.current || !ownsSession() || !current || !serviceId) return;
        const updated = current.services.find(service => service.id === serviceId);
        if (draft?.service?.id === serviceId) {
          setDraft(updated ? draftFor(updated) : null);
          setPicker(null);
        }
        setFeedback({
          area: updated && area !== "list" ? "connection" : "list",
          tone: "error",
          message: t(updated ? "modelServices.changed" : "modelServices.removedElsewhere"),
        });
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setPending(null);
        onBusyChange(false);
      }
    }
  }

  async function removeService(service: ModelService, trigger: HTMLButtonElement) {
    const ownsSession = captureAuthSession(token, sessionId ?? undefined);
    const confirmed = await confirm({
      title: t("modelServices.removeTitle"),
      description: t("modelServices.removeConfirm", { name: service.name }),
      confirmLabel: t("modelServices.remove"),
      variant: "destructive",
      returnFocusTo: trigger,
    });
    if (!mounted.current || !ownsSession()) return;
    if (!confirmed) return;
    removeTrigger.current = trigger;
    await run({ action: "remove", id: service.id, revision: service.revision });
  }

  function fetchModels(trigger?: HTMLButtonElement, restore = false) {
    if (!draft || inFlight.current) return;
    const { service } = draft;
    const connection = providerConnection(draft);
    if (connection.api_key !== undefined && !keyReferenceReady) return;
    if (trigger) pickerTrigger.current = trigger;
    void run({
      action: "preview",
      restore,
      connection: {
        ...connection,
        target: service ? { id: service.id, revision: service.revision } : undefined,
      },
    });
  }

  function openPicker(trigger: HTMLButtonElement) {
    if (!draft || inFlight.current) return;
    pickerTrigger.current = trigger;
    const { candidates, models, planId } = providerSelection(draft);
    setPicker({ candidates, models, planId });
  }

  function saveProvider() {
    if (!draft) return;
    const { service, name, requestId } = draft;
    const connection = providerConnection(draft);
    if (connection.api_key !== undefined && !keyReferenceReady) return;
    const selection = providerSelection(draft);
    const saved = service && providerRoute(service.protocol, service.base_url) === providerRoute(draft.protocol, draft.base)
      ? new Map(service.candidates.map(candidate => [candidate.id, candidate]))
      : undefined;
    const models = selection.confirmed
      ? selection.candidates
        .filter(candidate => selection.models.has(candidate.id))
        .map(candidate => editedModel(candidate, saved?.get(candidate.id)))
      : null;
    if (!service && !models?.length) return;
    const config = {
      ...connection,
      name: name.trim() || new URL(connection.base_url).host,
      selection: { models, plan_id: models?.length ? selection.planId ?? undefined : undefined },
    };
    void run(service
      ? { ...config, action: "update", id: service.id, revision: service.revision }
      : { ...config, action: "create", request_id: requestId });
  }

  function applyAccess(access: AdminPlanModelAccess) {
    platformAccess.setData(current => ({
      access: [...(current?.access ?? []).filter(row =>
        row.plan_id !== access.plan_id || row.model_profile_id !== access.model_profile_id), access],
    }));
  }

  const editor = draft && (
    <ProviderEditor
      id={editorId}
      draft={draft}
      pending={pending}
      writable={writable}
      keyReferenceReady={keyReferenceReady}
      hasReferencedKey={Boolean(referencedKey)}
      keyReference={scope === "platform" && draftServiceId && (
        <DataState state={credentialReferences.state} error={credentialReferences.error} onRetry={credentialReferences.reload}>
          {referencedKey && <ModelKeyReference secretRef={referencedKey}
            disabled={working || credentialReferences.state !== "success" || Boolean(credentialReferences.error)}
            onEdit={trigger => setKeyEditor({ secretRef: referencedKey, owner: { kind: "service", id: draftServiceId }, trigger })} />}
        </DataState>
      )}
      error={feedback?.area === "connection" && feedback.tone === "error" ? feedback.message : undefined}
      onChange={next => {
        setDraft(next);
        if (feedback?.area === "connection") setFeedback(null);
      }}
      onAddImageModel={scope === "platform" ? addImageModel : undefined}
      onFetch={fetchModels}
      onRestore={() => fetchModels(undefined, true)}
      onChooseModels={openPicker}
      onSave={saveProvider}
      onClose={closeEditor}
    />
  );

  return (
    <section aria-label={t(scope === "personal" ? "modelServices.personalTitle" : "modelServices.platformTitle")} className="min-w-0 space-y-3">
      {resource.state !== "error" && resource.error && (
        <ErrorState error={resource.error} onRetry={resource.reload} className="wrap-anywhere" />
      )}
      {platformModels.error && <ErrorState error={platformModels.error} onRetry={platformModels.reload} className="wrap-anywhere" />}
      {feedback?.area === "list" && (feedback.tone === "error"
        ? <ErrorState error={feedback.message} className="wrap-anywhere" />
        : <p role="status" className="text-sm text-muted-foreground">{feedback.message}</p>)}
      {(services.length > 0 || resource.state !== "success") && <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
        {services.length > 0 && (
          <ul className="space-y-2.5" role="list">
            {services.map(service => {
              const expanded = draft?.service?.id === service.id;
              const showModels = expandedServiceId === service.id && !expanded;
              const profiles = profilesByService.get(service.id);
              const models = showModels && profiles
                ? [...new Set([...service.models, ...profiles.keys()])]
                : service.models;
              const keyState = t(service.has_key ? "modelServices.keyConfigured" : "modelServices.keyMissing");
              return (
                <li key={service.id} data-slot="model-provider" className="min-w-0 rounded-xl border bg-card">
                  <div className="flex min-h-14 items-center gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      aria-expanded={showModels}
                      aria-label={t("modelServices.providerModels", { name: service.name })}
                      disabled={working || expanded}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                      onClick={() => setExpandedServiceId(showModels ? null : service.id)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-semibold" title={service.name}>{service.name}</span>
                          <span
                            role="img"
                            aria-label={keyState}
                            title={keyState}
                            className={cn("size-1.5 shrink-0 rounded-full", service.has_key ? "bg-emerald-500" : "bg-muted-foreground/50")}
                          />
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {t("modelServices.enabledModels", { count: service.models.length })}
                        </span>
                      </span>
                      <ChevronDownIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", showModels && "rotate-180")} />
                    </button>
                    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        aria-expanded={expanded}
                        aria-controls={expanded ? editorId : undefined}
                        aria-label={t(expanded ? "modelServices.collapseProvider" : "modelServices.editProvider", { name: service.name })}
                        disabled={working || (!writable && !expanded)}
                        onClick={event => expanded ? closeEditor() : openEditor(service, event.currentTarget)}
                      >
                        {t(expanded ? "modelServices.collapse" : "modelServices.edit")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className="size-8 px-0 text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto sm:px-2.5"
                        aria-label={t("modelServices.removeProvider", { name: service.name })}
                        title={t("modelServices.removeProvider", { name: service.name })}
                        disabled={working || !writable}
                        onClick={event => void removeService(service, event.currentTarget)}
                      >
                        <Trash2Icon aria-hidden="true" className="sm:hidden" />
                        <span className="hidden sm:inline">{t("modelServices.remove")}</span>
                      </Button>
                    </div>
                  </div>
                  {showModels && (
                    <div className="min-w-0 space-y-2 border-t px-3 py-2 sm:px-4">
                      {scope === "platform" && (platformAccess.error || plans.error) && (
                        <ErrorState error={(platformAccess.error ?? plans.error)?.message ?? ""} onRetry={() => {
                          void platformAccess.reload();
                          void plans.reload();
                        }} />
                      )}
                      {models.length === 0 ? <p className="py-1 text-sm text-muted-foreground">{t("modelServices.noEnabledModels")}</p> : (
                        <ul className="divide-y">
                          {models.map(name => {
                            const profile = profiles?.get(name);
                            const opened = profile ? openPlansByModel.get(profile.id) : undefined;
                            return (
                              <li key={name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                <div className="min-w-0 flex-1 wrap-anywhere text-sm">
                                  {profile?.display_name ?? service.candidates.find(candidate => candidate.id === name)?.name ?? name}
                                  {profile && (!profile.enabled || modelAccessReady) && (
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                      {!profile.enabled ? t("system.common.status.disabled")
                                        : opened?.length ? t("modelServices.openToPlans", { plans: opened.join("、") })
                                        : t("modelServices.awaitingPlan")}
                                    </p>
                                  )}
                                </div>
                                {profile && (
                                  <div className="flex flex-wrap gap-1">
                                    <Button type="button" variant="ghost" size="sm" disabled={working || !writable}
                                      onClick={event => setProfileEditor({ profile, trigger: event.currentTarget })}>
                                      {t("modelServices.parameters")}
                                    </Button>
                                    <Button type="button" variant="ghost" size="sm" disabled={working || !profile.enabled || !modelAccessReady}
                                      onClick={event => setPermissions({ profile, trigger: event.currentTarget })}>
                                      {t("modelServices.planPermissions")}
                                    </Button>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                  {expanded && editor}
                </li>
              );
            })}
          </ul>
        )}
      </DataState>}
      {independentProfiles.length > 0 && (
        <ul role="list" aria-label={t("modelServices.independentModels")} className="min-w-0 space-y-2.5">
          {independentProfiles.map(profile => {
            const secretRef = profile.upstream_api_key_ref?.trim();
            return (
              <li key={profile.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2.5">
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <div className="text-sm font-medium">{profile.display_name}</div>
                  <p className="text-xs text-muted-foreground">
                    {profile.endpoint_kind === "openai_images" ? t("modelServices.imageGeneration") : profile.upstream_model_name}
                  </p>
                  {secretRef && <ModelKeyReference secretRef={secretRef} disabled={working}
                    onEdit={trigger => setKeyEditor({ secretRef, owner: { kind: "model", id: profile.id }, trigger })} />}
                </div>
                <Button type="button" variant="outline" size="sm" disabled={working}
                  onClick={event => setProfileEditor({ profile, trigger: event.currentTarget })}>
                  {t("modelServices.parameters")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? editor : (
        <Button ref={addButton} type="button" variant="outline"
          className="h-11 w-full rounded-xl border-dashed bg-transparent text-sm"
          disabled={working || (scope === "personal" && !writable)}
          onClick={event => openEditor(null, event.currentTarget)}>
          <PlusIcon aria-hidden="true" />{t("modelServices.add")}
        </Button>
      )}
      {picker && draft && (
        <ProviderModelPicker
          name={draft.name.trim() || draft.service?.name || t("modelServices.add")}
          selection={picker}
          limit={Math.max(MAX_ENABLED_MODELS, draft.service?.models.length ?? 0)}
          plans={scope === "platform" ? activePlans : undefined}
          planError={plans.error?.message}
          reloadPlans={plans.reload}
          loading={pending === "preview"}
          writable={writable}
          error={feedback?.area === "picker" ? feedback.message : undefined}
          onChange={setPicker}
          onRefresh={() => fetchModels()}
          onApply={({ candidates, models, planId }) => {
            if (inFlight.current) return;
            setDraft({
              ...draft,
              selection: { route: providerRoute(draft.protocol, draft.base), candidates, models, planId },
            });
            closePicker();
          }}
          onClose={closePicker}
          onCloseAutoFocus={event => {
            const target = pickerTrigger.current ?? editorTrigger.current;
            if (target?.isConnected && !target.disabled) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
        />
      )}
      {profileEditor && <ModelProfileEditor key={profileEditor.profile?.id ?? "create"} {...profileEditor} token={token} sessionId={sessionId}
        onBusyChange={onBusyChange} onClose={() => setProfileEditor(null)} />}
      {keyEditor && <ReferencedModelKeyDialog key={JSON.stringify([keyEditor.owner, keyEditor.secretRef])} target={keyEditor} token={token} sessionId={sessionId}
        onBusyChange={onBusyChange} onClose={() => setKeyEditor(null)} />}
      {permissions && <PlatformModelAccessDialog
        profile={permissions.profile}
        trigger={permissions.trigger}
        plans={activePlans}
        access={platformAccess.data?.access ?? []}
        token={token}
        sessionId={sessionId}
        onApplied={applyAccess}
        onBusyChange={onBusyChange}
        onClose={() => setPermissions(null)}
      />}
    </section>
  );
}

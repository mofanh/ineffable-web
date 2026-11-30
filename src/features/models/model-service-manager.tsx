import * as React from "react";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, PlusIcon } from "lucide-react";

import { AsyncButton, DataState, ErrorState, FormField, ToggleField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { invalidatePlanAccessReads } from "@/features/admin-management/editor-requests";
import { useAuthSession } from "@/features/auth/app-session";
import { listAdminLlmSecrets, listAdminModelProfiles, listAdminPlans, listAdminPlatformModelAccess, type AdminModelProfile, type AdminPlan, type AdminPlanModelAccess } from "@/lib/api/api-client";
import { captureAuthSession } from "@/lib/api/auth-session-runtime";
import { normalizeAppError } from "@/lib/app/api-errors";
import { confirm } from "@/lib/app/confirm";
import { invalidateApiResourceCache, useApiResource } from "@/lib/app/use-api-resource";
import { cn } from "@/lib/utils";
import { invalidateModelCatalog } from "./api/invalidate-model-catalog";
import { configureModelService, listModelServices, protocols, type ConfigureService, type ModelService, type Protocol, type ServiceScope } from "./api/model-services";
import { ModelProfileEditor } from "./model-profile-editor";
import { PlatformModelAccessDialog } from "./platform-model-access-dialog";
import { ModelKeyReference, ReferencedModelKeyDialog, type ModelKeyTarget } from "./referenced-model-key";

type Draft = {
  requestId: string;
  service: ModelService | null;
  name: string;
  protocol: Protocol;
  base: string;
  key: string;
  clearKey: boolean;
  models: ReadonlySet<string>;
  planId: string | null;
};
type Action = ConfigureService["action"];

function draftFor(service: ModelService | null): Draft {
  return {
    requestId: crypto.randomUUID(),
    service,
    name: service?.name ?? "",
    protocol: service?.protocol ?? "openai_compatible",
    base: service?.base_url ?? protocols.openai_compatible[1],
    key: "",
    clearKey: false,
    models: new Set(service?.models),
    planId: null,
  };
}

function connectionChanged(draft: Draft) {
  const { service, name, protocol, base, key, clearKey } = draft;
  return !service || name.trim() !== service.name || protocol !== service.protocol ||
    base.trim() !== service.base_url || key.trim() !== "" || clearKey;
}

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
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [pending, setPending] = React.useState<Action | null>(null);
  const [error, setError] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [expandedServiceId, setExpandedServiceId] = React.useState<string | null>(null);
  const [permissions, setPermissions] = React.useState<{ profile: AdminModelProfile; trigger: HTMLButtonElement } | null>(null);
  const [profileEditor, setProfileEditor] = React.useState<{ profile: AdminModelProfile | null; trigger: HTMLButtonElement | null } | null>(null);
  const [keyEditor, setKeyEditor] = React.useState<ModelKeyTarget | null>(null);
  const [manualOpen, setManualOpen] = React.useState(false);
  const mounted = React.useRef(false);
  const openedModelLink = React.useRef<string | null>(null);
  const inFlight = React.useRef(false);
  const editorTrigger = React.useRef<HTMLButtonElement | null>(null);
  const removeTrigger = React.useRef<HTMLButtonElement | null>(null);
  const addButton = React.useRef<HTMLButtonElement>(null);
  const modelHeading = React.useRef<HTMLHeadingElement>(null);
  const focusDiscoveredModels = React.useRef(false);
  const editorId = React.useId();
  const load = React.useCallback(
    () => listModelServices(scope, token, sessionId ?? undefined),
    [scope, token, sessionId],
  );
  const resource = useApiResource({ cacheKey: ["model-services", scope, sessionId], load });
  const loadPlans = React.useCallback(() => listAdminPlans(token), [token]);
  const plans = useApiResource({
    enabled: scope === "platform" && Boolean(draft?.service || expandedServiceId),
    cacheKey: ["model-service-plans", sessionId],
    load: loadPlans,
  });
  const loadPlatformModels = React.useCallback(
    () => listAdminModelProfiles(token, sessionId ?? undefined),
    [token, sessionId],
  );
  const platformModels = useApiResource({
    enabled: scope === "platform" && Boolean(expandedServiceId || manualOpen || requestedModelId),
    cacheKey: ["platform-model-profiles", sessionId],
    load: loadPlatformModels,
  });
  const openModelLink = React.useEffectEvent((id: string) => {
    const profile = platformModels.data?.profiles.find(item => item.id === id && !item.archived_at);
    if (!profile) {
      setError(t("modelServices.modelUnavailable"));
      return;
    }
    if (profile.service) setExpandedServiceId(profile.service.id);
    else setManualOpen(true);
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
  const profilesByService = React.useMemo(() => {
    const services = new Map<string, Map<string, AdminModelProfile>>();
    for (const profile of platformModels.data?.profiles ?? []) {
      if (!profile.service || profile.archived_at) continue;
      const profiles = services.get(profile.service.id) ?? new Map<string, AdminModelProfile>();
      profiles.set(profile.upstream_model_name, profile);
      services.set(profile.service.id, profiles);
    }
    return services;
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
    if (focusDiscoveredModels.current) {
      focusDiscoveredModels.current = false;
      modelHeading.current?.focus();
    }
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
    editorTrigger.current = trigger;
    setDraft(draftFor(service));
    setError("");
    setStatus("");
  }

  function closeEditor() {
    setDraft(null);
    setError("");
  }

  async function run(action: ConfigureService) {
    if (inFlight.current || !writable) return;
    const ownsSession = captureAuthSession(token, sessionId ?? undefined);
    if (!ownsSession()) return;
    inFlight.current = true;
    onBusyChange(true);
    setPending(action.action);
    setError("");
    setStatus("");
    try {
      const { id, service } = await configureModelService(scope, token, action, sessionId ?? undefined);
      if (!ownsSession()) return;
      if (action.action !== "discover") {
        invalidateModelCatalog(sessionId, token);
        if (scope === "platform") {
          invalidateApiResourceCache(["system-model-usage", sessionId]);
          invalidateApiResourceCache(["platform-model-profiles", sessionId]);
          invalidateApiResourceCache(["platform-model-settings", sessionId]);
          invalidatePlanAccessReads(sessionId);
          invalidateApiResourceCache(["system-plans", sessionId]);
          invalidateApiResourceCache(["model-credential-references", sessionId]);
        }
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
        if (draft?.service?.id === target) closeEditor();
        if (expandedServiceId === target) setExpandedServiceId(null);
        const removed = services.find(item => item.id === target);
        if (removed) setStatus(t("modelServices.removed", { name: removed.name }));
        return;
      }
      if (!service) return;
      if (action.action === "select") {
        closeEditor();
        setExpandedServiceId(service.id);
        setStatus(t("modelServices.applied", { name: service.name }));
      } else {
        const next = draftFor(service);
        if (draft?.service?.id === service.id && draft.service.base_url === service.base_url &&
          draft.service.protocol === service.protocol) {
          const available = new Set([...service.models, ...service.candidates.map(model => model.id)]);
          next.models = new Set([...draft.models].filter(model => available.has(model)));
          next.planId = draft.planId;
        }
        focusDiscoveredModels.current = true;
        setDraft(next);
        if (action.action === "create" || action.action === "update") {
          setStatus(t("modelServices.connectionSaved"));
        }
      }
    } catch (cause) {
      if (!mounted.current || !ownsSession()) return;
      const failure = normalizeAppError(cause, { fallbackMessage: t("modelServices.failed") });
      setError(failure.message);
      if (failure.status === 409 || failure.status === 404) {
        const current = await resource.reload();
        if (!mounted.current || !ownsSession() || !current || !("id" in action)) return;
        const updated = current.services.find(service => service.id === action.id);
        if (draft?.service?.id === action.id) setDraft(updated ? draftFor(updated) : null);
        setError(t(updated ? "modelServices.changed" : "modelServices.removedElsewhere"));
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

  function fetchModels() {
    if (!draft) return;
    const { service, name, protocol, key, clearKey, requestId } = draft;
    if ((key.trim() || clearKey) && !keyReferenceReady) return;
    if (service && !connectionChanged(draft)) {
      void run({ action: "discover", id: service.id, revision: service.revision });
      return;
    }
    const base = draft.base.trim();
    const config = {
      name: name.trim() || new URL(base).host,
      protocol,
      base_url: base,
      api_key: clearKey ? "" : key.trim() || undefined,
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
      modelHeading={modelHeading}
      scope={scope}
      plans={plans.data?.plans ?? []}
      planError={plans.error?.message}
      reloadPlans={plans.reload}
      keyReferenceReady={keyReferenceReady}
      hasReferencedKey={Boolean(referencedKey)}
      keyReference={scope === "platform" && draftServiceId && (
        <DataState state={credentialReferences.state} error={credentialReferences.error} onRetry={credentialReferences.reload}>
          {referencedKey && <ModelKeyReference secretRef={referencedKey}
            disabled={working || credentialReferences.state !== "success" || Boolean(credentialReferences.error)}
            onEdit={trigger => setKeyEditor({ secretRef: referencedKey, owner: { kind: "service", id: draftServiceId }, trigger })} />}
        </DataState>
      )}
      onChange={setDraft}
      onFetch={fetchModels}
      onApply={service => void run({
        action: "select", id: service.id, revision: service.revision,
        models: [...draft.models], plan_id: draft.planId ?? undefined,
      })}
      onClose={closeEditor}
    />
  );

  return (
    <section aria-label={t(scope === "personal" ? "modelServices.personalTitle" : "modelServices.platformTitle")} className="min-w-0 space-y-3">
      {resource.state !== "error" && resource.error && (
        <ErrorState error={resource.error} onRetry={resource.reload} className="wrap-anywhere" />
      )}
      {error && <ErrorState error={error} className="wrap-anywhere" />}
      {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
      <DataState state={resource.state} error={resource.error} onRetry={resource.reload}>
        {services.length > 0 && (
          <ul className="space-y-3" role="list">
            {services.map(service => {
              const expanded = draft?.service?.id === service.id;
              const showModels = expandedServiceId === service.id && !expanded;
              const profiles = profilesByService.get(service.id);
              const models = showModels && profiles
                ? [...new Set([...service.models, ...profiles.keys()])]
                : service.models;
              const keyState = t(service.has_key ? "modelServices.keyConfigured" : "modelServices.keyMissing");
              return (
                <li key={service.id} data-slot="model-provider" className="min-w-0 rounded-2xl border bg-card">
                  <div className="flex min-h-16 items-center justify-between gap-2 px-3 py-3 sm:gap-4 sm:px-4">
                    <button
                      type="button"
                      aria-expanded={showModels}
                      aria-label={t("modelServices.providerModels", { name: service.name })}
                      disabled={working || expanded}
                      className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                      onClick={() => setExpandedServiceId(showModels ? null : service.id)}
                    >
                      <span className="flex items-center gap-2">
                        <ChevronDownIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", !showModels && "-rotate-90")} />
                        <span className="truncate text-sm font-semibold" title={service.name}>{service.name}</span>
                        <span
                          role="img"
                          aria-label={keyState}
                          title={keyState}
                          className={cn("size-2 shrink-0 rounded-full", service.has_key ? "bg-emerald-500" : "bg-muted-foreground/50")}
                        />
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground wrap-anywhere">
                        {URL.canParse(service.base_url) ? new URL(service.base_url).host : service.base_url} · {t("modelServices.enabledModels", { count: service.models.length })}
                      </span>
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
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={t("modelServices.removeProvider", { name: service.name })}
                        disabled={working || !writable}
                        onClick={event => void removeService(service, event.currentTarget)}
                      >
                        {t("modelServices.remove")}
                      </Button>
                    </div>
                  </div>
                  {showModels && (
                    <div className="min-w-0 space-y-2 border-t px-3 py-2 sm:px-4">
                      {scope === "platform" && (platformModels.error || platformAccess.error || plans.error) && (
                        <ErrorState error={(platformModels.error ?? platformAccess.error ?? plans.error)?.message ?? ""} onRetry={() => {
                          void platformModels.reload();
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
        {adding ? (
          <div className={cn("rounded-2xl border bg-card", services.length > 0 && "mt-4")}>
            <h3 className="px-4 py-3 text-sm font-semibold">{t("modelServices.add")}</h3>
            {editor}
          </div>
        ) : (
          <Button
            ref={addButton}
            type="button"
            variant="outline"
            className={cn("h-12 w-full rounded-2xl border-dashed bg-transparent text-sm", services.length > 0 && "mt-4")}
            disabled={working || !writable}
            onClick={event => openEditor(null, event.currentTarget)}
          >
            <PlusIcon aria-hidden="true" />{t("modelServices.add")}
          </Button>
        )}
      </DataState>
      {scope === "platform" && (
        <section className="min-w-0 rounded-2xl border bg-card">
          <button type="button" aria-expanded={manualOpen} disabled={working}
            className="flex w-full items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setManualOpen(!manualOpen)}>
            {t("modelServices.manualSetup")}
            <ChevronDownIcon aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground", manualOpen && "rotate-180")} />
          </button>
          {manualOpen && (
            <div className="min-w-0 border-t px-3 py-2 sm:px-4">
              <DataState state={platformModels.state} error={platformModels.error} onRetry={platformModels.reload}>
                <ul className="divide-y">
                  {(platformModels.data?.profiles ?? []).filter(profile => !profile.service && !profile.archived_at).map(profile => {
                    const secretRef = profile.upstream_api_key_ref?.trim()
                    return (
                      <li key={profile.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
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
                    )
                  })}
                </ul>
                <Button type="button" variant="outline" className="my-2" disabled={working || platformModels.state !== "success" || Boolean(platformModels.error)}
                  onClick={event => setProfileEditor({ profile: null, trigger: event.currentTarget })}>
                  <PlusIcon aria-hidden="true" />{t("modelServices.addManualModel")}
                </Button>
              </DataState>
            </div>
          )}
        </section>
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

function ProviderEditor({ id, draft, pending, writable, modelHeading, scope, plans, planError, reloadPlans, keyReferenceReady, hasReferencedKey, keyReference, onChange, onFetch, onApply, onClose }: {
  id: string;
  draft: Draft;
  pending: Action | null;
  writable: boolean;
  modelHeading: React.Ref<HTMLHeadingElement>;
  scope: ServiceScope;
  plans: readonly AdminPlan[];
  planError?: string;
  reloadPlans: () => void;
  keyReferenceReady: boolean;
  hasReferencedKey: boolean;
  keyReference?: React.ReactNode;
  onChange: (draft: Draft) => void;
  onFetch: () => void;
  onApply: (service: ModelService) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = React.useState("");
  const [replacingKey, setReplacingKey] = React.useState(false);
  const { service } = draft;
  const changed = connectionChanged(draft);
  const locked = pending !== null || !writable;
  const planOptions = plans.filter(plan => plan.enabled && !plan.archived_at);
  const candidates = new Map([
    ...(service?.models ?? []).map(model => [model, model] as const),
    ...(service?.candidates ?? []).map(model => [model.id, model.name || model.id] as const),
  ]);
  const query = search.trim().toLowerCase();
  const matches = [...candidates].filter(([id, name]) => (id + " " + name).toLowerCase().includes(query));
  const selectionChanged = service && (draft.planId || draft.models.size !== service.models.length ||
    service.models.some(model => !draft.models.has(model)));

  return (
    <div id={id} data-slot="model-provider-editor" className="grid gap-4 border-t p-3 sm:p-4">
      <form onSubmit={event => { event.preventDefault(); onFetch(); }}>
        <fieldset disabled={locked} className="grid min-w-0 gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("modelServices.name")}>
              <FormControl>
                <Input maxLength={128} value={draft.name} onChange={event => onChange({ ...draft, name: event.target.value })} />
              </FormControl>
            </FormField>
            <FormField label={t("modelServices.protocol")}>
              <Select value={draft.protocol} disabled={locked} onValueChange={(value: Protocol) => onChange({
                ...draft,
                protocol: value,
                base: draft.base === protocols[draft.protocol][1] ? protocols[value][1] : draft.base,
              })}>
                <FormControl><SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger></FormControl>
                <SelectContent position="popper" align="start">
                  {Object.entries(protocols).map(([value, [label]]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label={t("modelServices.address")}>
            <FormControl>
              <Input autoFocus={!service} type="url" required value={draft.base} onChange={event => onChange({ ...draft, base: event.target.value })} />
            </FormControl>
          </FormField>
          {keyReference}
          {keyReferenceReady && hasReferencedKey && (
            <div>
              <Button type="button" variant="outline" size="sm" aria-expanded={replacingKey} onClick={() => {
                if (replacingKey) onChange({ ...draft, key: "", clearKey: false });
                setReplacingKey(!replacingKey);
              }}>
                {t(replacingKey ? "modelServices.cancelDedicatedKey" : "modelServices.useDedicatedKey")}
              </Button>
            </div>
          )}
          {keyReferenceReady && (!hasReferencedKey || replacingKey) && (
            <FormField label={t(hasReferencedKey ? "modelServices.dedicatedKey" : "modelServices.key")}
              description={hasReferencedKey ? t("modelServices.dedicatedKeyHint") : undefined}>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="new-password"
                  maxLength={1024}
                  disabled={draft.clearKey}
                  placeholder={!hasReferencedKey && service?.has_key ? t("modelServices.keepKey") : undefined}
                  value={draft.key}
                  onChange={event => onChange({ ...draft, key: event.target.value })}
                />
              </FormControl>
            </FormField>
          )}
          {keyReferenceReady && !hasReferencedKey && service?.has_key && (
            <ToggleField label={t("modelServices.clearKey")} checked={draft.clearKey} disabled={locked}
              onCheckedChange={clearKey => onChange({ ...draft, clearKey, key: "" })} />
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {!service && <Button type="button" variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>}
            <AsyncButton
              type="submit"
              variant={changed ? "default" : "outline"}
              disabled={!keyReferenceReady && Boolean(draft.key || draft.clearKey)}
              isLoading={pending === "create" || pending === "update" || pending === "discover"}
              loadingLabel={t("modelServices.working")}
            >
              {t(changed ? "modelServices.saveDiscover" : "modelServices.discover")}
            </AsyncButton>
          </div>
        </fieldset>
      </form>
      {service && (
        <div className="space-y-3 border-t pt-4">
          <h3 ref={modelHeading} tabIndex={-1} className="text-sm font-semibold">{t("modelServices.catalog")}</h3>
          {candidates.size > 0 ? (
            <fieldset disabled={locked || changed} className="grid min-w-0 gap-3">
              <Input aria-label={t("modelServices.filter")} placeholder={t("modelServices.filter")} value={search} onChange={event => setSearch(event.target.value)} />
              <div className="max-h-56 overflow-y-auto overscroll-contain rounded-xl border">
                {matches.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t("modelServices.noMatches")}</p>}
                {matches.map(([model, name]) => (
                  <label key={model} className="flex min-h-10 cursor-pointer items-center gap-3 border-b px-3 py-2 last:border-b-0 hover:bg-muted/50">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={draft.models.has(model)}
                      onChange={event => {
                        const next = new Set(draft.models);
                        if (event.target.checked) next.add(model);
                        else next.delete(model);
                        onChange({ ...draft, models: next });
                      }}
                    />
                    <span className="min-w-0 text-sm wrap-anywhere">
                      {name}
                      {model !== name && <small className="block text-xs text-muted-foreground">{model}</small>}
                    </span>
                  </label>
                ))}
              </div>
              {scope === "platform" && (
                <FormField label={t("modelServices.plan")}>
                  <Select value={draft.planId === null ? "unchanged" : "plan:" + draft.planId}
                    disabled={locked || changed}
                    onValueChange={value => onChange({ ...draft, planId: value === "unchanged" ? null : value.slice("plan:".length) })}>
                    <FormControl><SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent position="popper" align="start">
                      <SelectItem value="unchanged">{t("modelServices.noGrant")}</SelectItem>
                      {planOptions.map(plan => (
                        <SelectItem key={plan.id} value={"plan:" + plan.id}>{plan.display_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {planError && <ErrorState error={planError} onRetry={reloadPlans} />}
                </FormField>
              )}
              <AsyncButton type="button" className="justify-self-end" disabled={!selectionChanged} isLoading={pending === "select"}
                loadingLabel={t("modelServices.working")} onClick={() => onApply(service)}>
                {t("modelServices.apply", { count: draft.models.size })}
              </AsyncButton>
            </fieldset>
          ) : <p className="text-sm text-muted-foreground">{t("modelServices.empty")}</p>}
        </div>
      )}
    </div>
  );
}

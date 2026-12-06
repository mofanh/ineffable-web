import { FormControl } from "@/components/app/form"
import * as React from "react";
import { readPlanAccess, isWriteOutcomeUnknown } from "@/features/admin-management/editor-requests";
import { useEditorGuard } from "@/features/admin-management/use-editor-guard";
import { invalidateModelCatalog, invalidatePlanModelAccess } from "@/features/models/api/invalidate-model-catalog";
import { ModelAvailabilitySelect, modelAvailability, modelAvailabilityFlags } from "@/features/models/model-availability";
import { useTranslation } from "react-i18next";
import {
  BotIcon,
  ChevronDownIcon,
  Edit3Icon,
  PackageIcon,
  PlusIcon,
  SaveIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AppBarChart,
  type AppBarChartDatum,
  type AppBarChartSeries,
  AppDialog,
  AppDialogFooter,
  AppDisclosureSection,
  AppExpandablePanel,
  AppFieldGrid,
  AppListToolbar,
  AppSearchBar,
  AppSectionCard,
  DataTableBody,
  DataTableHeader,
  DataTableShell,
  EmptyState,
  FormField,
  StatusBadge,
  ToggleField,
} from "@/components/app";
import { useAuthSession } from "@/features/auth/app-session";
import {
  createAdminPlan,
  deleteAdminPlan,
  listAdminCapabilityFamilies,
  listAdminModelProfiles,
  listAdminPlanInsights,
  listAdminPlans,
  setAdminPlanModelAvailability,
  updateAdminPlan,
  type AdminModelProfile,
  type AdminCapabilityFamilyCatalogEntry,
  type AdminPlan,
  type AdminPlanInsight,
  type AdminPlanPayload,
  type AdminPlanModelAccess,
} from "@/lib/api/api-client";
import { captureAuthSession } from "@/lib/api/auth-session-runtime";
import { normalizeAppError } from "@/lib/app/api-errors";
import { confirm } from "@/lib/app/confirm";
import { notify } from "@/lib/app/notifications";
import {
  invalidateApiResourceCache,
  useApiResource,
  type ApiResourceState,
} from "@/lib/app/use-api-resource";
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n";

import {
  AdminAccessDenied,
  SystemPageShell,
  emptyPlan,
  modelAccessFor,
  normalizeAccess,
  numberOrNull,
  systemStatusLabel,
  type LoadState,
} from "./shared";
import { CapabilityFamilySelector } from "./capability-family-selector";

type PlanInsight = {
  planId: string;
  assignedUsers: number;
  currentCredits: number;
  storageBytes: number;
  creditPressurePercent: number;
  storagePressurePercent?: number;
};

export function SystemPlanManagementPage() {
  const { t } = useTranslation();
  const { accessToken, currentSessionId, currentUser } = useAuthSession();
  const [selectedPlanId, setSelectedPlanId] = React.useState("free");
  const [accessRowsByPlanId, setAccessRowsByPlanId] = React.useState<
    Record<string, AdminPlanModelAccess[]>
  >({});
  const [query, setQuery] = React.useState("");
  const [expandedPlanIds, setExpandedPlanIds] = React.useState<Set<string>>(
    () => new Set(),
  );
  const [editingPlan, setEditingPlan] = React.useState<AdminPlanPayload | null>(
    null,
  );
  const [editingPlanId, setEditingPlanId] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [state, setState] = React.useState<LoadState>("idle");
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");
  const isAdmin = currentUser?.role === "admin";
  const editor = useEditorGuard(currentSessionId);
  const [accessDraft, setAccessDraft] = React.useState<AdminPlanModelAccess[] | null>(null);
  const accessBaseline = React.useRef<AdminPlanModelAccess[]>([]);
  const planBaseline = React.useRef<string | null>(null);
  const [saveBlocked, setSaveBlocked] = React.useState(false);
  const [editorError, setEditorError] = React.useState("");
  const accessReadGeneration = React.useRef(0);
  React.useEffect(() => {
    editor.begin();
    setSaveBlocked(false);
    setDialogOpen(false);
    setEditingPlan(null);
    setAccessDraft(null);
    setEditorError("");
    setState("idle");
  }, [currentSessionId, editor]);

  function closeEditor(open: boolean) {
    if (open || !editor.close()) return;
    setDialogOpen(false);
    setEditingPlan(null);
    setAccessDraft(null);
    setEditorError("");
  }
  async function loadEditorAccess(planId: string) {
    const isCurrent = editor.capture();
    setAccessDraft(null);
    setEditorError("");
    try {
      const result = await readPlanAccess(accessToken!, currentSessionId, planId);
      if (!isCurrent()) return;
      accessBaseline.current = result.access.map(normalizeAccess);
      setAccessDraft(accessBaseline.current);
      setAccessRowsByPlanId(current => ({ ...current, [planId]: accessBaseline.current }));
    } catch (error) {
      if (isCurrent()) setEditorError(normalizeAppError(error, { fallbackMessage: t("system.plans.accessLoadFailedTitle") }).message);
    }
  }


  const loadPlans = React.useCallback(async () => {
    if (!accessToken || !isAdmin) {
      return {
        models: [] as AdminModelProfile[],
        plans: [] as AdminPlan[],
        insights: [] as AdminPlanInsight[],
      };
    }
    const [modelResult, planResult, insightResult] = await Promise.all([
      listAdminModelProfiles(accessToken),
      listAdminPlans(accessToken),
      listAdminPlanInsights(accessToken),
    ]);
    return {
      models: modelResult.profiles,
      plans: planResult.plans,
      insights: insightResult.insights,
    };
  }, [accessToken, isAdmin]);
  const planResource = useApiResource({
    enabled: Boolean(accessToken && isAdmin),
    cacheKey: ["system-plans", currentSessionId],
    load: loadPlans,
    errorMessage: t("system.plans.loadFailed"),
  });
  const loadCapabilityFamilies = React.useCallback(async () => {
    if (!accessToken || !isAdmin) {
      return [] as AdminCapabilityFamilyCatalogEntry[];
    }
    return (await listAdminCapabilityFamilies(accessToken)).items;
  }, [accessToken, isAdmin]);
  const capabilityFamilyResource = useApiResource({
    enabled: Boolean(accessToken && isAdmin),
    cacheKey: ["admin-capability-families", currentSessionId],
    load: loadCapabilityFamilies,
    errorMessage: t("system.plans.form.capabilityFamiliesLoadFailed"),
  });
  const models = React.useMemo(
    () => planResource.data?.models ?? [],
    [planResource.data?.models],
  );
  const plans = React.useMemo(
    () => planResource.data?.plans ?? [],
    [planResource.data?.plans],
  );
  const insights = React.useMemo(
    () => planResource.data?.insights ?? [],
    [planResource.data?.insights],
  );

  React.useEffect(() => {
    if (!plans.length) return;
    setSelectedPlanId((current) =>
      plans.some((plan) => plan.id === current && !plan.archived_at)
        ? current
        : (plans.find((plan) => !plan.archived_at)?.id ?? "free"),
    );
  }, [plans]);

  React.useEffect(() => {
    if (!accessToken || !isAdmin || !selectedPlanId || !planResource.data) {
      return;
    }

    let cancelled = false;
    const planId = selectedPlanId;
    const readGeneration = ++accessReadGeneration.current;
    void readPlanAccess(accessToken, currentSessionId, selectedPlanId)
      .then((result) => {
        if (!cancelled && accessReadGeneration.current === readGeneration) {
          setAccessRowsByPlanId((current) => ({
            ...current,
            [planId]: result.access.map(normalizeAccess),
          }));
        }
      })
      .catch((loadError) => {
        if (!cancelled && accessReadGeneration.current === readGeneration) {
          const appError = normalizeAppError(loadError, {
            fallbackMessage: t("system.plans.loadFailed"),
          });
          setError(appError.message);
          notify.error({
            title: t("system.plans.accessLoadFailedTitle"),
            description: appError.message,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, currentSessionId, isAdmin, planResource.data, selectedPlanId, t]);

  const filteredPlans = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return plans;
    return plans.filter((plan) =>
      `${plan.id} ${plan.name} ${plan.display_name}`
        .toLowerCase()
        .includes(keyword),
    );
  }, [plans, query]);

  const activeModels = React.useMemo(
    () => models.filter((model) => !model.archived_at),
    [models],
  );

  const planInsights = React.useMemo(
    () => buildPlanInsights({ insights, plans }),
    [insights, plans],
  );

  const metrics = React.useMemo(
    () => [
      {
        label: t("system.plans.metrics.plans"),
        value: String(plans.length),
        detail: t("system.plans.metrics.enabled", {
          count: plans.filter((plan) => plan.enabled && !plan.archived_at)
            .length,
        }),
        icon: PackageIcon,
        tone: "blue" as const,
      },
      {
        label: t("system.plans.metrics.models"),
        value: String(models.length),
        detail: t("system.plans.metrics.configurable"),
        icon: BotIcon,
        tone: "green" as const,
      },
      {
        label: t("system.plans.metrics.users"),
        value: formatCompactNumber(planInsights.assignedUsers),
        detail: t("system.plans.metrics.usersDetail"),
        icon: PackageIcon,
        tone: "indigo" as const,
      },
    ],
    [models.length, planInsights.assignedUsers, plans, t],
  );

  function openCreateDialog() {
    editor.begin();
    setSaveBlocked(false);
    setState("idle");
    setEditorError("");
    accessBaseline.current = [];
    planBaseline.current = null;
    setAccessDraft([]);
    setEditingPlan(structuredClone(emptyPlan));
    setEditingPlanId(null);
    setDialogOpen(true);
  }

  function openEditDialog(plan: AdminPlan) {
    editor.begin();
    setSaveBlocked(false);
    setState("idle");
    setEditorError("");
    const payload: AdminPlanPayload = {
      name: plan.name,
      display_name: plan.display_name,
      monthly_credit_limit: plan.monthly_credit_limit ?? null,
      workspace_storage_limit_bytes: plan.workspace_storage_limit_bytes ?? null,
      max_workspace_count: plan.max_workspace_count ?? null,
      max_members_per_workspace: plan.max_members_per_workspace ?? null,
      workspace_object_count_limit: plan.workspace_object_count_limit ?? null,
      max_file_size_bytes: plan.max_file_size_bytes ?? null,
      max_active_cloud_sandboxes: plan.max_active_cloud_sandboxes ?? null,
      agent_evolution_policy: {
        ...plan.agent_evolution_policy,
        runtime_lab_allowed_component_kinds: [
          ...plan.agent_evolution_policy.runtime_lab_allowed_component_kinds,
        ],
      },
      capability_exposure_policy: {
        ...plan.capability_exposure_policy,
        allowed_modes: [...plan.capability_exposure_policy.allowed_modes],
        allowed_families: [...plan.capability_exposure_policy.allowed_families],
      },
      enabled: plan.enabled,
    };
    setEditingPlan(payload);
    planBaseline.current = JSON.stringify(payload);
    void loadEditorAccess(plan.id);
    setEditingPlanId(plan.id);
    setSelectedPlanId(plan.id);
    setDialogOpen(true);
  }

  function toggleExpandedPlan(planId: string) {
    setSelectedPlanId(planId);
    setExpandedPlanIds((current) => {
      return current.has(planId) ? new Set() : new Set([planId]);
    });
  }

  async function savePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accessToken || !editingPlan || !accessDraft || saveBlocked) return;
    const ownsSession = captureAuthSession(accessToken, currentSessionId ?? undefined);
    if (!ownsSession() || !editor.startSave()) return;
    const isCurrent = editor.capture();
    const payload = editingPlan;
    let planId = editingPlanId;
    const saved: string[] = [];
    let creating = false;
    let pendingSection = t("system.plans.form.basic");
    setState("saving");
    setEditorError("");
    accessReadGeneration.current += 1;
    try {
      if (!planId || planBaseline.current !== JSON.stringify(payload)) {
        creating = !planId;
        const result = planId
          ? await updateAdminPlan(accessToken, planId, payload, currentSessionId ?? undefined)
          : await createAdminPlan(accessToken, payload, currentSessionId ?? undefined);
        if (!ownsSession()) return;
        invalidateApiResourceCache(["system-users", currentSessionId]);
        invalidateApiResourceCache(["model-service-plans", currentSessionId]);
        invalidateApiResourceCache(["platform-model-settings", currentSessionId]);
        invalidateModelCatalog(currentSessionId, accessToken);
        if (!isCurrent()) {
          invalidateApiResourceCache(["system-plans", currentSessionId]);
          return;
        }
        creating = false;
        planId = result.plan.id;
        setEditingPlanId(planId);
        planBaseline.current = JSON.stringify(payload);
        saved.push(pendingSection);
        planResource.setData(current => ({ models: current?.models ?? [], plans: [result.plan, ...(current?.plans ?? []).filter(item => item.id !== result.plan.id)], insights: current?.insights ?? [] }));
      }
      for (const draft of accessDraft) {
        const next = { ...draft, plan_id: planId! };
        const previous = accessBaseline.current.find(row => row.model_profile_id === next.model_profile_id);
        if (modelAvailability(previous) === modelAvailability(next)) continue;
        pendingSection = `${t("system.plans.editor.modelAccess")} · ${models.find(model => model.id === next.model_profile_id)?.display_name ?? next.model_profile_id}`;
        const result = await setAdminPlanModelAvailability(accessToken, next, currentSessionId ?? undefined);
        if (!ownsSession()) return;
        invalidatePlanModelAccess(currentSessionId, accessToken, result.access.plan_id);
        if (!isCurrent()) {
          invalidateApiResourceCache(["system-plans", currentSessionId]);
          return;
        }
        accessReadGeneration.current += 1;
        const normalized = normalizeAccess(result.access);
        accessBaseline.current = [...accessBaseline.current.filter(row => row.model_profile_id !== normalized.model_profile_id), normalized];
        setAccessDraft(current => current?.map(row => row.model_profile_id === normalized.model_profile_id ? normalized : row) ?? null);
        setAccessRowsByPlanId(current => ({ ...current, [planId!]: [...(current[planId!] ?? []).filter(row => row.model_profile_id !== normalized.model_profile_id), normalized] }));
        saved.push(pendingSection);
      }
      setSelectedPlanId(planId!);
      setMessage(t("system.plans.savedMessage", { name: payload.display_name }));
      notify.success({ title: t("system.plans.saved"), description: payload.display_name });
      editor.finishSave();
      setState("idle");
      closeEditor(false);
    } catch (error) {
      if (!isCurrent()) return;
      const appError = normalizeAppError(error, { fallbackMessage: t("system.plans.saveFailed") });
      if (creating && isWriteOutcomeUnknown(appError)) {
        setSaveBlocked(true);
        setEditorError(t("system.adminEditor.outcomeUnknown", { action: t("system.plans.add") }));
        return;
      }
      const reason = appError.message;
      setEditorError(t("system.adminEditor.saveIncomplete", { saved: saved.join("、") || t("system.adminEditor.noneSaved"), pending: pendingSection, reason }));
    } finally {
      if (isCurrent()) { editor.finishSave(); setState("idle"); }
    }
  }

  async function deletePlan(plan: AdminPlan) {
    if (!accessToken || plan.id === "free" || plan.archived_at) return;
    const ownsSession = captureAuthSession(accessToken, currentSessionId ?? undefined);
    const confirmed = await confirm({
      title: t("system.plans.deleteTitle", { name: plan.display_name }),
      description: t("system.plans.deleteDescription"),
      confirmLabel: t("system.plans.deleteConfirm"),
      variant: "destructive",
    });
    if (!confirmed || !ownsSession()) return;
    setState("saving");
    setError("");
    try {
      const result = await deleteAdminPlan(accessToken, plan.id, currentSessionId ?? undefined);
      if (!ownsSession()) return;
      planResource.setData((current) => ({
        models: current?.models ?? [],
        plans: [
          result.plan,
          ...(current?.plans ?? []).filter(
            (item) => item.id !== result.plan.id,
          ),
        ],
        insights: current?.insights ?? [],
      }));
      invalidateApiResourceCache(["system-users", currentSessionId]);
      invalidateApiResourceCache(["model-service-plans", currentSessionId]);
      invalidateApiResourceCache(["platform-model-settings", currentSessionId]);
      invalidateModelCatalog(currentSessionId, accessToken);
      setSelectedPlanId((current) => (current === plan.id ? "free" : current));
      setMessage(
        t("system.plans.deletedMessage", { name: result.plan.display_name }),
      );
      notify.success({
        title: t("system.plans.deleted"),
        description: result.plan.display_name,
      });
    } catch (deleteError) {
      if (!ownsSession()) return;
      const appError = normalizeAppError(deleteError, {
        fallbackMessage: t("system.plans.deleteFailed"),
      });
      setError(appError.message);
      notify.error({
        title: t("system.plans.deleteFailedTitle"),
        description: appError.message,
      });
    } finally {
      if (ownsSession()) setState("idle");
    }
  }

  if (!isAdmin) return <AdminAccessDenied />;

  return (
    <SystemPageShell
      title={t("system.plans.title")}
      subtitle={t("system.plans.subtitle")}
      metrics={metrics}
      state={state}
      resourceState={planResource.state}
      resourceError={planResource.error}
      message={message}
      error={error}
      onRefresh={() => void planResource.reload()}
    >
      <AppSectionCard
        title={t("system.plans.pressureTitle")}
        description={t("system.plans.pressureDescription")}
        icon={PackageIcon}
      >
        <AppBarChart
          data={planInsights.chartData}
          series={planInsights.chartSeries}
          height={220}
          valueFormatter={formatCompactNumber}
          emptyTitle={t("system.plans.pressureEmpty")}
          emptyDescription={t("system.plans.pressureEmptyDescription")}
        />
      </AppSectionCard>

      <AppSectionCard
        title={t("system.plans.listTitle")}
        description={t("system.plans.listDescription")}
        icon={PackageIcon}
      >
        <AppListToolbar
          search={
            <AppSearchBar
              value={query}
              onChange={setQuery}
              placeholder={t("system.plans.search")}
            />
          }
          actions={
            <Button type="button" onClick={openCreateDialog}>
              <PlusIcon />
              {t("system.plans.add")}
            </Button>
          }
          className="-mx-4 -mt-4 mb-4"
        />
        <div className="grid gap-3">
          {filteredPlans.length > 0 ? (
            <DataTableShell tableClassName="min-w-0">
              <DataTableHeader>
                <tr>
                  <th className="w-12 px-2 py-3 sm:px-4" />
                  <th className="w-auto px-3 py-3 sm:px-4">
                    {t("system.plans.columns.plan")}
                  </th>
                  <th className="hidden w-32 px-4 py-3 @xl/table:table-cell">
                    {t("system.plans.columns.monthlyLimit")}
                  </th>
                  <th className="hidden w-32 px-4 py-3 @3xl/table:table-cell">
                    {t("system.plans.columns.workspace")}
                  </th>
                  <th className="hidden w-24 px-4 py-3 @4xl/table:table-cell">
                    {t("system.plans.columns.access")}
                  </th>
                  <th className="hidden w-32 px-4 py-3 @5xl/table:table-cell">
                    {t("system.plans.columns.pressure")}
                  </th>
                  <th className="hidden w-20 px-3 py-3 @sm/table:table-cell sm:w-24 sm:px-4">
                    {t("system.plans.columns.status")}
                  </th>
                  <th className="w-24 px-3 py-3 text-right sm:w-40 sm:px-4">
                    {t("system.plans.columns.actions")}
                  </th>
                </tr>
              </DataTableHeader>
              <DataTableBody>
                {filteredPlans.map((plan) => {
                  const expanded = expandedPlanIds.has(plan.id);
                  const accessRows = accessRowsByPlanId[plan.id];
                  const insight = planInsights.byPlanId.get(plan.id);
                  const accessCount = accessRows
                    ? accessRows.filter((item) => item.visible).length
                    : "-";
                  return (
                    <React.Fragment key={plan.id}>
                      <tr className="hover:bg-muted/20">
                        <td className="px-2 py-3 sm:px-4">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={
                              expanded
                                ? t("system.plans.collapse")
                                : t("system.plans.expand")
                            }
                            disabled={Boolean(plan.archived_at)}
                            onClick={() => toggleExpandedPlan(plan.id)}
                          >
                            <ChevronDownIcon
                              className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`}
                            />
                          </Button>
                        </td>
                        <td className="min-w-0 px-3 py-3 sm:px-4">
                          <div className="truncate font-medium">
                            {plan.display_name}
                          </div>
                          <div className="mt-1 truncate text-xs text-muted-foreground">
                            {plan.id} / {plan.name}
                          </div>
                          <div className="mt-2 @sm/table:hidden">
                            <StatusBadge
                              status={
                                plan.archived_at
                                  ? "archived"
                                  : plan.enabled
                                    ? "enabled"
                                    : "disabled"
                              }
                              label={systemStatusLabel(
                                plan.archived_at
                                  ? "archived"
                                  : plan.enabled
                                    ? "enabled"
                                    : "disabled",
                              )}
                            />
                          </div>
                        </td>
                        <td className="hidden px-4 py-3 @xl/table:table-cell">
                          {plan.monthly_credit_limit ??
                            t("system.plans.unlimited")}
                        </td>
                        <td className="hidden px-4 py-3 @3xl/table:table-cell">
                          <div>
                            {formatBytesLimit(
                              plan.workspace_storage_limit_bytes,
                            )}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {t("system.plans.workspaceSummary", {
                              spaces: formatLimitCount(
                                plan.max_workspace_count,
                              ),
                              members: formatLimitCount(
                                plan.max_members_per_workspace,
                              ),
                            })}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {t("system.plans.objectSummary", {
                              objects: formatLimitCount(
                                plan.workspace_object_count_limit,
                              ),
                              fileSize: formatBytesLimit(
                                plan.max_file_size_bytes,
                              ),
                            })}
                          </div>
                        </td>
                        <td className="hidden px-4 py-3 @4xl/table:table-cell">
                          {accessCount}
                        </td>
                        <td className="hidden px-4 py-3 @5xl/table:table-cell">
                          <div>
                            {t("system.plans.usersCount", {
                              count: formatCompactNumber(
                                insight?.assignedUsers ?? 0,
                              ),
                            })}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {t("system.plans.creditsCount", {
                              count: formatCompactNumber(
                                insight?.currentCredits ?? 0,
                              ),
                            })}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {t("system.plans.storageUsed", {
                              value: formatBytesLimit(
                                insight?.storageBytes ?? 0,
                              ),
                            })}
                          </div>
                        </td>
                        <td className="hidden px-3 py-3 @sm/table:table-cell sm:px-4">
                          <StatusBadge
                            status={
                              plan.archived_at
                                ? "archived"
                                : plan.enabled
                                  ? "enabled"
                                  : "disabled"
                            }
                            label={systemStatusLabel(
                              plan.archived_at
                                ? "archived"
                                : plan.enabled
                                  ? "enabled"
                                  : "disabled",
                            )}
                          />
                        </td>
                        <td className="px-3 py-3 sm:px-4">
                          <div className="flex justify-end gap-1 sm:gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={t("system.plans.edit")}
                              onClick={() => openEditDialog(plan)}
                              disabled={Boolean(plan.archived_at)}
                            >
                              <Edit3Icon />
                              <span className="hidden sm:inline">
                                {t("system.plans.edit")}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={t("system.plans.delete")}
                              onClick={() => void deletePlan(plan)}
                              disabled={
                                state !== "idle" ||
                                plan.id === "free" ||
                                Boolean(plan.archived_at)
                              }
                            >
                              <Trash2Icon />
                              <span className="hidden sm:inline">
                                {t("system.plans.delete")}
                              </span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr>
                          <td colSpan={8} className="p-0">
                            <AppExpandablePanel>
                              <PlanAccessPanel
                                activeModels={activeModels}
                                accessRows={accessRows}
                                insight={insight}
                                plan={plan}
                                planId={plan.id}
                              />
                            </AppExpandablePanel>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </DataTableBody>
            </DataTableShell>
          ) : null}
          {filteredPlans.length === 0 ? (
            <EmptyState
              title={t("system.plans.empty")}
              detail={t("system.plans.emptyDescription")}
            />
          ) : null}
        </div>
      </AppSectionCard>

      <AppDialog
        open={dialogOpen}
        title={
          editingPlanId
            ? t("system.plans.editTitle")
            : t("system.plans.addTitle")
        }
        description={t("system.plans.dialogDescription")}
        maxWidth="3xl"
        footer={
          editingPlan ? (
            <AppDialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={state === "saving"}
                onClick={() => closeEditor(false)}
              >
                {t("system.plans.form.cancel")}
              </Button>
              <Button
                type="submit"
                form="admin-plan-form"
                disabled={state !== "idle" || !accessDraft || saveBlocked}
              >
                <SaveIcon />
                {t("system.plans.form.save")}
              </Button>
            </AppDialogFooter>
          ) : undefined
        }
        onOpenChange={closeEditor}
      >
        {editorError ? <p role="alert" className="mb-4 text-sm text-destructive">{editorError}</p> : null}
        {saveBlocked ? <Button type="button" variant="outline" className="mb-4" onClick={() => { closeEditor(false); void planResource.reload(); }}>{t("system.adminEditor.closeAndRefresh")}</Button> : null}
        {editingPlan ? (
          <fieldset disabled={state === "saving" || saveBlocked} className="min-w-0">
          <PlanForm
            plan={editingPlan}
            capabilityFamilies={capabilityFamilyResource.data ?? []}
            capabilityFamiliesState={capabilityFamilyResource.state}
            capabilityFamiliesError={capabilityFamilyResource.error?.message ?? ""}
            onCapabilityFamiliesRetry={() => void capabilityFamilyResource.reload()}
            onChange={setEditingPlan}
            onSubmit={savePlan}
          >
            <AppDisclosureSection title={t("system.plans.editor.modelAccess")} description={t("system.plans.editor.draftNotice")}>
              {accessDraft ? <ModelAccessFields models={activeModels} rows={accessDraft} planId={editingPlanId ?? ""} onChange={next => setAccessDraft(current => [...(current ?? []).filter(row => row.model_profile_id !== next.model_profile_id), next])} /> :
                <EmptyState title={editorError ? t("system.plans.accessLoadFailedTitle") : t("system.plans.access.loading")} action={editorError ? <Button type="button" variant="outline" onClick={() => void loadEditorAccess(editingPlanId!)}>{t("common.retry")}</Button> : undefined} />}
            </AppDisclosureSection>
          </PlanForm>
          </fieldset>
        ) : null}
      </AppDialog>
    </SystemPageShell>
  );
}

function buildPlanInsights({
  insights,
  plans,
}: {
  insights: AdminPlanInsight[];
  plans: AdminPlan[];
}) {
  const byPlanId = new Map<string, PlanInsight>();
  const aggregateByPlanId = new Map(
    insights.map((insight) => [insight.plan_id, insight]),
  );

  for (const plan of plans) {
    const aggregate = aggregateByPlanId.get(plan.id);
    const assignedUsers = aggregate?.assigned_users ?? 0;
    const currentCredits = aggregate?.current_credits ?? 0;
    const storageBytes = aggregate?.storage_bytes ?? 0;
    const aggregateCreditLimit =
      plan.monthly_credit_limit == null
        ? null
        : plan.monthly_credit_limit * Math.max(assignedUsers, 1);
    const aggregateStorageLimit =
      plan.workspace_storage_limit_bytes == null
        ? null
        : plan.workspace_storage_limit_bytes *
          Math.max(aggregate?.workspace_count ?? 0, 1);

    byPlanId.set(plan.id, {
      planId: plan.id,
      assignedUsers,
      currentCredits,
      storageBytes,
      creditPressurePercent:
        aggregateCreditLimit && aggregateCreditLimit > 0
          ? Math.round((currentCredits / aggregateCreditLimit) * 100)
          : 0,
      storagePressurePercent:
        aggregateStorageLimit && aggregateStorageLimit > 0
          ? Math.round((storageBytes / aggregateStorageLimit) * 100)
          : undefined,
    });
  }

  const chartData: AppBarChartDatum[] = plans
    .filter((plan) => !plan.archived_at)
    .slice(0, 8)
    .map((plan) => {
      const insight = byPlanId.get(plan.id);
      return {
        label: plan.display_name,
        users: insight?.assignedUsers ?? 0,
        credits: insight?.currentCredits ?? 0,
        storage_gb: (insight?.storageBytes ?? 0) / 1024 / 1024 / 1024,
      };
    });
  const chartSeries: AppBarChartSeries[] = [
    {
      key: "users",
      label: i18n.t("system.plans.chart.users"),
      color: "var(--chart-1)",
    },
    {
      key: "credits",
      label: i18n.t("system.plans.chart.credits"),
      color: "var(--chart-2)",
    },
    {
      key: "storage_gb",
      label: i18n.t("system.plans.chart.storage"),
      color: "var(--chart-3)",
    },
  ];

  return {
    assignedUsers: Array.from(byPlanId.values()).reduce(
      (total, item) => total + item.assignedUsers,
      0,
    ),
    byPlanId,
    chartData,
    chartSeries,
  };
}

function PlanAccessPanel({
  activeModels,
  accessRows,
  insight,
  plan,
  planId,
}: {
  activeModels: AdminModelProfile[];
  accessRows?: AdminPlanModelAccess[];
  insight?: PlanInsight;
  plan: AdminPlan;
  planId: string;
}) {
  const { t } = useTranslation();
  if (!accessRows) {
    return (
      <EmptyState
        title={t("system.plans.access.loading")}
        detail={t("system.plans.access.loadingDescription")}
      />
    );
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-2 md:grid-cols-3">
        <InsightItem
          label={t("system.plans.access.assignedUsers")}
          value={formatCompactNumber(insight?.assignedUsers ?? 0)}
          detail={t("system.plans.access.activeAssignments")}
        />
        <InsightItem
          label={t("system.plans.access.monthlyCredits")}
          value={formatCompactNumber(insight?.currentCredits ?? 0)}
          detail={
            plan.monthly_credit_limit
              ? t("system.plans.access.aggregatePercent", {
                  percent: formatCompactNumber(
                    insight?.creditPressurePercent ?? 0,
                  ),
                })
              : t("system.plans.access.noCreditLimit")
          }
        />
        <InsightItem
          label="Workspace Storage"
          value={formatBytesLimit(insight?.storageBytes ?? 0)}
          detail={
            insight?.storagePressurePercent == null
              ? t("system.plans.access.noStorageLimit")
              : t("system.plans.access.aggregatePercent", {
                  percent: formatCompactNumber(insight.storagePressurePercent),
                })
          }
        />
      </div>
      <div className="text-sm text-muted-foreground">
        {t("system.plans.access.notice", { plan: planId })}
      </div>
      <ModelAccessFields models={activeModels} rows={accessRows} planId={planId} />
      {activeModels.length === 0 ? (
        <EmptyState
          title={t("system.plans.access.noModels")}
          detail={t("system.plans.access.noModelsDescription")}
        />
      ) : null}
    </div>
  );
}

function InsightItem({
  detail,
  label,
  value,
}: {
  detail: string;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2 text-sm">
      <div className="text-[11px] font-medium uppercase text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 font-medium">{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">{detail}</div>
    </div>
  );
}

function ModelAccessFields({ models, rows, planId, onChange }: {
  models: AdminModelProfile[];
  rows: AdminPlanModelAccess[];
  planId: string;
  onChange?: (next: AdminPlanModelAccess) => void;
}) {
  const { t } = useTranslation();
  const byModel = new Map(rows.map(row => [row.model_profile_id, row]));
  const groups = new Map<string, { name: string; models: AdminModelProfile[] }>();
  for (const model of models) {
    const key = model.service?.id ?? "";
    const group = groups.get(key) ?? { name: model.service?.name ?? t("modelServices.manualModels"), models: [] };
    group.models.push(model);
    groups.set(key, group);
  }
  return (
    <div className="grid gap-4">
      {[...groups].map(([key, group]) => (
        <section key={key} aria-label={group.name} className="min-w-0 overflow-hidden rounded-lg border">
          <h4 className="border-b bg-muted/35 px-3 py-2 text-sm font-medium wrap-anywhere">{group.name}</h4>
          <div className="divide-y">
            {group.models.map(model => {
              const access = byModel.get(model.id);
              return (
                <div key={model.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <span className="min-w-0 text-sm wrap-anywhere">{model.display_name}</span>
                  <ModelAvailabilitySelect
                    label={t("modelServices.availabilityFor", { name: model.display_name })}
                    value={modelAvailability(access)}
                    onChange={onChange && (mode => onChange({
                      ...(access ?? modelAccessFor(planId, model.id)),
                      ...modelAvailabilityFlags(mode),
                    }))}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function PlanForm({
  children,
  plan,
  capabilityFamilies,
  capabilityFamiliesState,
  capabilityFamiliesError,
  onCapabilityFamiliesRetry,
  onChange,
  onSubmit,
}: {
  children?: React.ReactNode;
  plan: AdminPlanPayload;
  capabilityFamilies: AdminCapabilityFamilyCatalogEntry[];
  capabilityFamiliesState: ApiResourceState;
  capabilityFamiliesError: string;
  onCapabilityFamiliesRetry: () => void;
  onChange: React.Dispatch<React.SetStateAction<AdminPlanPayload | null>>;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const policy = plan.agent_evolution_policy;
  const capabilityPolicy = plan.capability_exposure_policy;

  function updatePolicy(
    patch: Partial<AdminPlanPayload["agent_evolution_policy"]>,
  ) {
    onChange((current) =>
      current
        ? {
            ...current,
            agent_evolution_policy: {
              ...current.agent_evolution_policy,
              ...patch,
            },
          }
        : current,
    );
  }

  function toggleRuntimeLabComponentKind(kind: string, checked: boolean) {
    const kinds = checked
      ? Array.from(
          new Set([...policy.runtime_lab_allowed_component_kinds, kind]),
        )
      : policy.runtime_lab_allowed_component_kinds.filter(
          (current) => current !== kind,
        );
    updatePolicy({ runtime_lab_allowed_component_kinds: kinds });
  }

  function updateCapabilityPolicy(
    patch: Partial<AdminPlanPayload["capability_exposure_policy"]>,
  ) {
    onChange((current) =>
      current
        ? {
            ...current,
            capability_exposure_policy: {
              ...current.capability_exposure_policy,
              ...patch,
            },
          }
        : current,
    );
  }

  function toggleCapabilityMode(
    mode: AdminPlanPayload["capability_exposure_policy"]["allowed_modes"][number],
    checked: boolean,
  ) {
    const allowedModes = checked
      ? Array.from(new Set([...capabilityPolicy.allowed_modes, mode]))
      : capabilityPolicy.allowed_modes.filter((item) => item !== mode);
    if (allowedModes.length === 0) return;
    const fallbackDefault = allowedModes.find((item) => item !== "custom");
    if (!fallbackDefault) return;
    updateCapabilityPolicy({
      allowed_modes: allowedModes,
      default_mode: allowedModes.includes(capabilityPolicy.default_mode)
        ? capabilityPolicy.default_mode
        : fallbackDefault,
    });
  }

  return (
    <form
      id="admin-plan-form"
      onSubmit={(event) => void onSubmit(event)}
      className="space-y-4"
    >
      <AppDisclosureSection title={t("system.plans.form.basic")}>
        <AppFieldGrid columns={1}>
          <FormField label={t("system.plans.form.internalName")} htmlFor="plan-internal-name">
            <FormControl><Input
              id="plan-internal-name"
              value={plan.name}
              onChange={(event) =>
                onChange((current) =>
                  current ? { ...current, name: event.target.value } : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.plans.form.displayName")} htmlFor="plan-display-name">
            <FormControl><Input
              id="plan-display-name"
              value={plan.display_name}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? { ...current, display_name: event.target.value }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <ToggleField
            label={t("system.plans.form.enable")}
            checked={plan.enabled}
            onCheckedChange={(checked) =>
              onChange((current) =>
                current ? { ...current, enabled: checked } : current,
              )
            }
          />
        </AppFieldGrid>
      </AppDisclosureSection>
      {children}
      <AppDisclosureSection
        title={t("system.plans.form.capabilityExposure")}
        description={t("system.plans.form.capabilityExposureDescription")}
        defaultOpen={false}
      >
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2">
            {(["smart", "clean", "full", "custom"] as const).map((mode) => (
              <ToggleField
                key={mode}
                label={t(`chat.composer.capabilityMode.${mode}`)}
                checked={capabilityPolicy.allowed_modes.includes(mode)}
                onCheckedChange={(checked) =>
                  toggleCapabilityMode(mode, checked)
                }
              />
            ))}
          </div>
          <FormField label={t("system.plans.form.defaultCapabilityMode")}>
            <Select
              value={capabilityPolicy.default_mode}
              onValueChange={(value) =>
                updateCapabilityPolicy({
                  default_mode: value as typeof capabilityPolicy.default_mode,
                })
              }
            >
              <FormControl><SelectTrigger>
                <SelectValue />
              </SelectTrigger></FormControl>
              <SelectContent>
                {capabilityPolicy.allowed_modes
                  .filter((mode) => mode !== "custom")
                  .map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {t(`chat.composer.capabilityMode.${mode}`)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            label={t("system.plans.form.allowedCapabilityFamilies")}
            description={t(
              "system.plans.form.allowedCapabilityFamiliesDescription",
            )} group
          >
            <CapabilityFamilySelector
              entries={capabilityFamilies}
              selected={capabilityPolicy.allowed_families}
              state={capabilityFamiliesState}
              error={capabilityFamiliesError}
              onRetry={onCapabilityFamiliesRetry}
              onChange={(allowedFamilies) =>
                updateCapabilityPolicy({ allowed_families: allowedFamilies })
              }
            />
          </FormField>
          <AppFieldGrid columns={2}>
            <PolicyNumberField
              label={t("system.plans.form.maxExposedTools")}
              value={capabilityPolicy.max_exposed_tools}
              onChange={(value) =>
                updateCapabilityPolicy({ max_exposed_tools: value })
              }
            />
            <PolicyNumberField
              label={t("system.plans.form.maxSchemaBytes")}
              value={capabilityPolicy.max_schema_bytes}
              onChange={(value) =>
                updateCapabilityPolicy({ max_schema_bytes: value })
              }
            />
            <PolicyNumberField
              label={t("system.plans.form.maxPrefetchedTools")}
              value={capabilityPolicy.max_prefetched_tools}
              onChange={(value) =>
                updateCapabilityPolicy({ max_prefetched_tools: value })
              }
            />
            <PolicyNumberField
              label={t("system.plans.form.maxDynamicTools")}
              value={capabilityPolicy.max_dynamic_tools}
              onChange={(value) =>
                updateCapabilityPolicy({ max_dynamic_tools: value })
              }
            />
            <PolicyNumberField
              label={t("system.plans.form.maxDiscoveryResults")}
              value={capabilityPolicy.max_discovery_results}
              onChange={(value) =>
                updateCapabilityPolicy({ max_discovery_results: value })
              }
            />
          </AppFieldGrid>
        </div>
      </AppDisclosureSection>
      <AppDisclosureSection
        title={t("system.plans.form.agentEvolution")}
        description={t("system.plans.form.agentEvolutionDescription")}
        defaultOpen={false}
      >
        <div className="space-y-4">
          <div className="grid gap-3">
            <ToggleField
              label={t("system.plans.form.definitionRecomposition")}
              checked={policy.allow_definition_recomposition}
              onCheckedChange={(checked) =>
                updatePolicy({
                  allow_definition_recomposition: checked,
                  ...(!checked
                    ? {
                        allow_artifact_nodes: false,
                        allow_runtime_lab: false,
                      }
                    : {}),
                })
              }
            />
            <ToggleField
              label={t("system.plans.form.artifactNodes")}
              checked={policy.allow_artifact_nodes}
              disabled={!policy.allow_definition_recomposition}
              onCheckedChange={(checked) =>
                updatePolicy({
                  allow_artifact_nodes: checked,
                  ...(!checked ? { allow_runtime_lab: false } : {}),
                })
              }
            />
            <ToggleField
              label={t("system.plans.form.runtimeLab")}
              checked={policy.allow_runtime_lab}
              disabled={!policy.allow_artifact_nodes}
              onCheckedChange={(checked) =>
                updatePolicy({
                  allow_runtime_lab: checked,
                  ...(checked
                    ? {
                        runtime_lab_ttl_seconds:
                          policy.runtime_lab_ttl_seconds ?? 3600,
                        max_runtime_labs: policy.max_runtime_labs ?? 1,
                        max_runtime_lab_components: Math.max(
                          policy.max_runtime_lab_components,
                          1,
                        ),
                        runtime_lab_allowed_component_kinds:
                          policy.runtime_lab_allowed_component_kinds.length > 0
                            ? policy.runtime_lab_allowed_component_kinds
                            : ["node"],
                      }
                    : {}),
                })
              }
            />
          </div>

          {policy.allow_definition_recomposition ? (
            <AppFieldGrid columns={2}>
              <PolicyNumberField
                label={t("system.plans.form.maxDefinitions")}
                value={policy.max_definitions}
                onChange={(value) => updatePolicy({ max_definitions: value })}
              />
              <PolicyNumberField
                label={t("system.plans.form.maxGenerationDepth")}
                value={policy.max_generation_depth}
                onChange={(value) =>
                  updatePolicy({ max_generation_depth: value })
                }
              />
              <PolicyNumberField
                label={t("system.plans.form.maxCandidates")}
                value={policy.max_candidates_per_evaluation}
                onChange={(value) =>
                  updatePolicy({ max_candidates_per_evaluation: value })
                }
              />
              <PolicyNumberField
                label={t("system.plans.form.maxParallelEvaluations")}
                value={policy.max_parallel_evaluations}
                onChange={(value) =>
                  updatePolicy({ max_parallel_evaluations: value })
                }
              />
              <PolicyNumberField
                label={t("system.plans.form.maxEvaluationTokens")}
                value={policy.max_evaluation_tokens}
                onChange={(value) =>
                  updatePolicy({ max_evaluation_tokens: value })
                }
              />
              <PolicyNumberField
                label={t("system.plans.form.maxEvaluationCredits")}
                value={policy.max_evaluation_cost_credits}
                step="0.1"
                onChange={(value) =>
                  updatePolicy({ max_evaluation_cost_credits: value })
                }
              />
              <PolicyNumberField
                label={t("system.plans.form.maxEvaluationWallMs")}
                value={policy.max_evaluation_wall_ms}
                onChange={(value) =>
                  updatePolicy({ max_evaluation_wall_ms: value })
                }
              />
            </AppFieldGrid>
          ) : null}

          {policy.allow_runtime_lab ? (
            <div className="space-y-3 rounded-md border border-border bg-muted/20 p-3">
              <div className="text-sm font-medium">
                {t("system.plans.form.runtimeLabLimits")}
              </div>
              <AppFieldGrid columns={2}>
                <PolicyOptionalNumberField
                  label={t("system.plans.form.cloudSandboxes")}
                  description={t(
                    "system.plans.form.cloudSandboxesDescription",
                  )}
                  value={plan.max_active_cloud_sandboxes}
                  onChange={(value) =>
                    onChange((current) =>
                      current
                        ? { ...current, max_active_cloud_sandboxes: value }
                        : current,
                    )
                  }
                />
                <PolicyNumberField
                  label={t("system.plans.form.runtimeLabTtl")}
                  value={policy.runtime_lab_ttl_seconds ?? 0}
                  onChange={(value) =>
                    updatePolicy({ runtime_lab_ttl_seconds: value })
                  }
                />
                <PolicyNumberField
                  label={t("system.plans.form.maxRuntimeLabs")}
                  value={policy.max_runtime_labs ?? 0}
                  onChange={(value) =>
                    updatePolicy({ max_runtime_labs: value })
                  }
                />
                <PolicyNumberField
                  label={t("system.plans.form.maxRuntimeLabComponents")}
                  value={policy.max_runtime_lab_components}
                  onChange={(value) =>
                    updatePolicy({ max_runtime_lab_components: value })
                  }
                />
                <PolicyNumberField
                  label={t("system.plans.form.revocationGrace")}
                  value={policy.runtime_lab_revocation_grace_seconds}
                  onChange={(value) =>
                    updatePolicy({
                      runtime_lab_revocation_grace_seconds: value,
                    })
                  }
                />
              </AppFieldGrid>
              <div>
                <div className="mb-2 text-sm font-medium">
                  {t("system.plans.form.allowedComponentKinds")}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {[
                    {
                      kind: "node",
                      label: t("system.plans.form.componentKinds.node"),
                    },
                    {
                      kind: "capability_provider",
                      label: t(
                        "system.plans.form.componentKinds.capability_provider",
                      ),
                    },
                    {
                      kind: "environment",
                      label: t("system.plans.form.componentKinds.environment"),
                    },
                    {
                      kind: "interface_adapter",
                      label: t(
                        "system.plans.form.componentKinds.interface_adapter",
                      ),
                    },
                  ].map(({ kind, label }) => (
                    <ToggleField
                      key={kind}
                      label={label}
                      checked={policy.runtime_lab_allowed_component_kinds.includes(
                        kind,
                      )}
                      onCheckedChange={(checked) =>
                        toggleRuntimeLabComponentKind(kind, checked)
                      }
                    />
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </AppDisclosureSection>
      <AppDisclosureSection
        title={t("system.plans.form.credits")}
        description={t("system.plans.form.creditsDescription")}
      >
        <AppFieldGrid columns={1}>
          <FormField label={t("system.plans.form.monthlyLimit")}>
            <FormControl><Input
              type="number"
              value={plan.monthly_credit_limit ?? ""}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? {
                        ...current,
                        monthly_credit_limit: numberOrNull(event.target.value),
                      }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
        </AppFieldGrid>
      </AppDisclosureSection>
      <AppDisclosureSection
        title={t("system.plans.form.workspace")}
        description={t("system.plans.form.workspaceDescription")}
      >
        <AppFieldGrid columns={1}>
          <FormField label={t("system.plans.form.storageGb")}>
            <FormControl><Input
              type="number"
              min={0}
              step="0.1"
              value={bytesToGigabytesInput(plan.workspace_storage_limit_bytes)}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? {
                        ...current,
                        workspace_storage_limit_bytes: gigabytesToBytesOrNull(
                          event.target.value,
                        ),
                      }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.plans.form.workspaceCount")}>
            <FormControl><Input
              type="number"
              min={0}
              step={1}
              value={plan.max_workspace_count ?? ""}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? {
                        ...current,
                        max_workspace_count: numberOrNull(event.target.value),
                      }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.plans.form.members")}>
            <FormControl><Input
              type="number"
              min={0}
              step={1}
              value={plan.max_members_per_workspace ?? ""}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? {
                        ...current,
                        max_members_per_workspace: numberOrNull(
                          event.target.value,
                        ),
                      }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.plans.form.objects")}>
            <FormControl><Input
              type="number"
              min={0}
              step={1}
              value={plan.workspace_object_count_limit ?? ""}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? {
                        ...current,
                        workspace_object_count_limit: numberOrNull(
                          event.target.value,
                        ),
                      }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.plans.form.fileMb")}>
            <FormControl><Input
              type="number"
              min={0}
              step="0.1"
              value={bytesToMegabytesInput(plan.max_file_size_bytes)}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? {
                        ...current,
                        max_file_size_bytes: megabytesToBytesOrNull(
                          event.target.value,
                        ),
                      }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
        </AppFieldGrid>
      </AppDisclosureSection>
    </form>
  );
}

function PolicyNumberField({
  label,
  value,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  step?: number | string;
  onChange: (value: number) => void;
}) {
  return (
    <FormField label={label}>
      <FormControl><Input
        type="number"
        min={0}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      /></FormControl>
    </FormField>
  );
}

function PolicyOptionalNumberField({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description: string;
  value?: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <FormField label={label} description={description}>
      <FormControl><Input
        type="number"
        min={0}
        step={1}
        value={value ?? ""}
        onChange={(event) => onChange(numberOrNull(event.target.value))}
      /></FormControl>
    </FormField>
  );
}

function bytesToGigabytesInput(value?: number | null) {
  if (value == null) return "";
  return String(Number((value / 1024 / 1024 / 1024).toFixed(2)));
}

function gigabytesToBytesOrNull(value: string) {
  const parsed = numberOrNull(value);
  if (parsed == null) return null;
  return Math.round(parsed * 1024 * 1024 * 1024);
}

function bytesToMegabytesInput(value?: number | null) {
  if (value == null) return "";
  return String(Number((value / 1024 / 1024).toFixed(2)));
}

function megabytesToBytesOrNull(value: string) {
  const parsed = numberOrNull(value);
  if (parsed == null) return null;
  return Math.round(parsed * 1024 * 1024);
}

function formatBytesLimit(value?: number | null) {
  if (value == null) return i18n.t("system.plans.unlimited");
  if (value >= 1024 * 1024 * 1024) {
    return `${formatCompactNumber(value / 1024 / 1024 / 1024)} GB`;
  }
  if (value >= 1024 * 1024) {
    return `${formatCompactNumber(value / 1024 / 1024)} MB`;
  }
  return `${formatCompactNumber(value)} B`;
}

function formatLimitCount(value?: number | null) {
  return value == null
    ? i18n.t("system.plans.unlimited")
    : formatCompactNumber(value);
}

function formatCompactNumber(value: number) {
  return new Intl.NumberFormat(
    normalizeLanguage(i18n.resolvedLanguage || i18n.language),
    {
      maximumFractionDigits: value >= 10 ? 1 : 2,
    },
  ).format(value);
}

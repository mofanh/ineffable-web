import { FormControl } from "@/components/app/form"
import { useSettingsOverlay } from "@/app/shell/settings-overlay-context";
import { useEditorGuard } from "@/features/admin-management/use-editor-guard";
import * as React from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  Edit3Icon,
  KeyRoundIcon,
  PlusIcon,
  SaveIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
} from "@/components/app";
import { useAuthSession } from "@/features/auth/app-session";
import {
  listAdminLlmSecrets,
  upsertAdminLlmSecret,
  type AdminLlmSecret,
  type AdminLlmSecretReference,
} from "@/lib/api/api-client";
import { normalizeAppError } from "@/lib/app/api-errors";
import { notify } from "@/lib/app/notifications";
import { useApiResource } from "@/lib/app/use-api-resource";
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n";

import {
  AdminAccessDenied,
  SystemPageShell,
  emptySecret,
  systemStatusLabel,
  type LoadState,
} from "./shared";

type SecretForm = typeof emptySecret;

type SecretInsight = {
  health: "healthy" | "missing" | "inactive" | "unused" | "environment";
  provider: string;
  referencedModels: AdminLlmSecretReference[];
};

export function SystemSecretManagementPage() {
  const { t } = useTranslation();
  const { openSettings } = useSettingsOverlay();
  const { accessToken, currentSessionId, currentUser } = useAuthSession();
  const [query, setQuery] = React.useState("");
  const [editingSecret, setEditingSecret] = React.useState<SecretForm | null>(
    null,
  );
  const [secretDialogMode, setSecretDialogMode] = React.useState<
    "create" | "edit"
  >("create");
  const [expandedSecretRefs, setExpandedSecretRefs] = React.useState<
    Set<string>
  >(() => new Set());
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const editor = useEditorGuard(currentSessionId);
  React.useEffect(() => {
    editor.begin();
    setDialogOpen(false);
    setEditingSecret(null);
    setState("idle");
    setError("");
  }, [currentSessionId, editor]);
  function closeEditor(open: boolean) {
    if (open || !editor.close()) return;
    setDialogOpen(false);
    setEditingSecret(null);
  }

  const [state, setState] = React.useState<LoadState>("idle");
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");
  const isAdmin = currentUser?.role === "admin";

  const loadSecrets = React.useCallback(async () => {
    if (!accessToken || !isAdmin) return { secrets: [], references: [] };
    return listAdminLlmSecrets(accessToken);
  }, [accessToken, isAdmin]);
  const secretResource = useApiResource({
    enabled: Boolean(accessToken && isAdmin),
    cacheKey: ["system-secrets", currentSessionId],
    load: loadSecrets,
    errorMessage: t("system.secrets.loadFailed"),
  });
  const secrets = React.useMemo(() => {
    const byRef = new Map((secretResource.data?.secrets ?? []).map(secret => [secret.secret_ref, secret]));
    for (const reference of secretResource.data?.references ?? []) {
      const ref = reference.secret_ref;
      if (byRef.has(ref)) continue;
      byRef.set(ref, { secret_ref: ref, status: "missing", has_secret: false, metadata_json: {} });
    }
    return [...byRef.values()];
  }, [secretResource.data]);

  const secretInsights = React.useMemo(
    () => buildSecretInsights(secrets, secretResource.data?.references ?? []),
    [secretResource.data?.references, secrets],
  );
  const editedModelCount = editingSecret
    ? (secretInsights.bySecretRef.get(editingSecret.secret_ref)?.referencedModels.length ?? 0)
    : 0;

  const filteredSecrets = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return secrets;
    return secrets.filter((secret) =>
      `${secret.secret_ref} ${secret.status} ${secretInsights.bySecretRef.get(secret.secret_ref)?.provider ?? ""}`
        .toLowerCase()
        .includes(keyword),
    );
  }, [query, secretInsights.bySecretRef, secrets]);

  const metrics = React.useMemo(
    () => [
      {
        label: t("system.secrets.metrics.refs"),
        value: String(secrets.length),
        detail: t("system.secrets.metrics.saved", {
          count: secrets.filter((secret) => secret.has_secret).length,
        }),
        icon: KeyRoundIcon,
        tone: "blue" as const,
      },
      {
        label: t("system.secrets.metrics.healthy"),
        value: String(
          secrets.filter(secret => secret.status === "active" && !secret.secret_ref.startsWith("env:")).length,
        ),
        detail: t("system.secrets.metrics.healthyDetail"),
        icon: CheckIcon,
        tone: "green" as const,
      },
      {
        label: t("system.secrets.metrics.missing"),
        value: String(secrets.filter(secret => !secret.has_secret && !secret.secret_ref.startsWith("env:")).length),
        detail: t("system.secrets.metrics.missingDetail"),
        icon: KeyRoundIcon,
        tone: "amber" as const,
      },
      {
        label: t("system.secrets.metrics.attention"),
        value: String(secretInsights.riskySecrets),
        detail: t("system.secrets.metrics.attentionDetail"),
        icon: AlertTriangleIcon,
        tone: "indigo" as const,
      },
    ],
    [secretInsights.riskySecrets, secrets, t],
  );

  function openCreateDialog() {
    editor.begin();
    setState("idle");
    setError("");
    setSecretDialogMode("create");
    setEditingSecret({ ...emptySecret, secret: "" });
    setDialogOpen(true);
  }

  function openEditDialog(secret: AdminLlmSecret) {
    editor.begin();
    setState("idle");
    setError("");
    setSecretDialogMode("edit");
    setEditingSecret({
      secret_ref: secret.secret_ref,
      secret: "",
      status: secret.has_secret ? secret.status : "active",
      metadata_json: secret.metadata_json ?? {},
    });
    setDialogOpen(true);
  }

  function toggleExpandedSecret(secretRef: string) {
    setExpandedSecretRefs((current) => {
      const next = new Set(current);
      if (next.has(secretRef)) {
        next.delete(secretRef);
      } else {
        next.add(secretRef);
      }
      return next;
    });
  }

  async function saveSecret(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accessToken || !editingSecret) return;
    if (editingSecret.secret_ref.trim().startsWith("env:")) {
      setError(t("modelServices.environmentKey"));
      return;
    }
    if (!editor.startSave()) return;
    const isCurrent = editor.capture();
    setState("saving");
    setError("");
    try {
      const result = await upsertAdminLlmSecret(accessToken, editingSecret);
      if (!isCurrent()) return;
      secretResource.setData((current) => ({
        secrets: [
          result.secret,
          ...(current?.secrets ?? []).filter(
            (item) => item.secret_ref !== result.secret.secret_ref,
          ),
        ],
        references: current?.references ?? [],
      }));
      setMessage(
        t("system.secrets.savedMessage", { ref: result.secret.secret_ref }),
      );
      notify.success({
        title: t("system.secrets.saved"),
        description: result.secret.secret_ref,
      });
      setDialogOpen(false);
    } catch (saveError) {
      if (!isCurrent()) return;
      const appError = normalizeAppError(saveError, {
        fallbackMessage: t("system.secrets.saveFailed"),
      });
      setError(appError.message);
      notify.error({
        title: t("system.secrets.saveFailedTitle"),
        description: appError.message,
      });
    } finally {
      if (isCurrent()) { editor.finishSave(); setState("idle"); }
    }
  }

  if (!isAdmin) return <AdminAccessDenied />;

  return (
    <SystemPageShell
      title={t("modelServices.referencedKeys")}
      subtitle={t("system.secrets.subtitle")}
      metrics={metrics}
      state={state}
      resourceState={secretResource.state}
      resourceError={secretResource.error}
      message={message}
      error={error}
      onRefresh={() => void secretResource.reload()}
    >
      <AppSectionCard
        title={t("system.secrets.healthTitle")}
        description={t("system.secrets.healthDescription")}
        icon={KeyRoundIcon}
      >
        <AppBarChart
          data={secretInsights.chartData}
          series={secretInsights.chartSeries}
          height={180}
          valueFormatter={formatCompactNumber}
          emptyTitle={t("system.secrets.healthEmpty")}
          emptyDescription={t("system.secrets.healthEmptyDescription")}
        />
      </AppSectionCard>

      <AppSectionCard
        title={t("system.secrets.listTitle")}
        icon={KeyRoundIcon}
      >
        <AppListToolbar
          search={
            <AppSearchBar
              value={query}
              onChange={setQuery}
              placeholder={t("system.secrets.search")}
            />
          }
          actions={
            <>
              <Button type="button" variant="outline" onClick={event => openSettings(event.currentTarget, "platform")}>
                {t("modelServices.configure")}
              </Button>
              <Button type="button" onClick={openCreateDialog}>
                <PlusIcon />
                {t("system.secrets.add")}
              </Button>
            </>
          }
          className="-mx-4 -mt-4 mb-4"
        />
        <div className="grid gap-3">
          {filteredSecrets.length > 0 ? (
            <DataTableShell tableClassName="min-w-0">
              <DataTableHeader>
                <tr>
                  <th className="w-12 px-2 py-3 sm:px-4" />
                  <th className="w-auto px-3 py-3 sm:px-4">
                    {t("system.secrets.columns.ref")}
                  </th>
                  <th className="hidden w-28 px-4 py-3 @2xl/table:table-cell">
                    {t("system.secrets.columns.provider")}
                  </th>
                  <th className="hidden w-24 px-4 py-3 @3xl/table:table-cell">
                    {t("system.secrets.columns.references")}
                  </th>
                  <th className="hidden w-28 px-4 py-3 @xl/table:table-cell">
                    {t("system.secrets.columns.saved")}
                  </th>
                  <th className="hidden w-20 px-3 py-3 @sm/table:table-cell sm:w-24 sm:px-4">
                    {t("system.secrets.columns.status")}
                  </th>
                  <th className="w-16 px-3 py-3 text-right sm:w-24 sm:px-4">
                    {t("system.secrets.columns.actions")}
                  </th>
                </tr>
              </DataTableHeader>
              <DataTableBody>
                {filteredSecrets.map((secret) => {
                  const expanded = expandedSecretRefs.has(secret.secret_ref);
                  const environment = secret.secret_ref.startsWith("env:");
                  const insight = secretInsights.bySecretRef.get(
                    secret.secret_ref,
                  );
                  return (
                    <React.Fragment key={secret.secret_ref}>
                      <tr className="hover:bg-muted/20">
                        <td className="px-2 py-3 sm:px-4">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={
                              expanded
                                ? t("system.secrets.collapse")
                                : t("system.secrets.expand")
                            }
                            onClick={() =>
                              toggleExpandedSecret(secret.secret_ref)
                            }
                          >
                            <ChevronDownIcon
                              className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`}
                            />
                          </Button>
                        </td>
                        <td className="min-w-0 px-3 py-3 sm:px-4">
                          <div className="truncate font-medium">
                            {secret.secret_ref}
                          </div>
                          <div className="mt-1 truncate text-xs text-muted-foreground">
                            {t(environment ? "modelServices.environmentKey" : "system.secrets.hidden")}
                          </div>
                          {!environment && <div className="mt-2 @sm/table:hidden">
                            <StatusBadge
                              status={secret.status}
                              label={systemStatusLabel(secret.status)}
                            />
                          </div>}
                        </td>
                        <td className="hidden min-w-0 px-4 py-3 @2xl/table:table-cell">
                          <div className="truncate" title={insight?.provider}>{insight?.provider || "—"}</div>
                        </td>
                        <td className="hidden px-4 py-3 @3xl/table:table-cell">
                          {t("system.secrets.modelCount", {
                            count: insight?.referencedModels.length ?? 0,
                          })}
                        </td>
                        <td className="hidden px-4 py-3 @xl/table:table-cell">
                          {!environment && <StatusBadge
                            status={secret.has_secret ? "saved" : "missing"}
                            label={systemStatusLabel(
                              secret.has_secret ? "saved" : "missing",
                            )}
                          />}
                        </td>
                        <td className="hidden px-3 py-3 @sm/table:table-cell sm:px-4">
                          {!environment && <StatusBadge
                            status={secret.status}
                            label={systemStatusLabel(secret.status)}
                          />}
                        </td>
                        <td className="px-3 py-3 sm:px-4">
                          <div className="flex justify-end">
                            {!environment && <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={t("system.secrets.edit")}
                              onClick={() => openEditDialog(secret)}
                            >
                              <Edit3Icon />
                              <span className="hidden sm:inline">
                                {t("system.secrets.edit")}
                              </span>
                            </Button>}
                          </div>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr>
                          <td colSpan={7} className="p-0">
                            <AppExpandablePanel>
                              <SecretDetail insight={insight} secret={secret} />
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
          {filteredSecrets.length === 0 ? (
            <EmptyState
              title={t("system.secrets.empty")}
              detail={t("system.secrets.emptyDescription")}
            />
          ) : null}
        </div>
      </AppSectionCard>

      <AppDialog
        open={dialogOpen}
        title={
          secretDialogMode === "create"
            ? t("system.secrets.addTitle")
            : t("system.secrets.editTitle")
        }
        description={
          secretDialogMode === "create"
            ? t("system.secrets.addDescription")
            : t("system.secrets.editDescription")
        }
        footer={
          editingSecret ? (
            <AppDialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => closeEditor(false)}
              >
                {t("system.secrets.form.cancel")}
              </Button>
              <Button
                type="submit"
                form="admin-secret-form"
                disabled={state !== "idle"}
              >
                <SaveIcon />
                {t("system.secrets.form.save")}
              </Button>
            </AppDialogFooter>
          ) : undefined
        }
        onOpenChange={closeEditor}
      >
        {editedModelCount > 0 && (
          <p className="mb-4 text-sm text-muted-foreground">
            {t("modelServices.keyAffectsModels", { count: editedModelCount })}
          </p>
        )}
        {editingSecret ? (
          <SecretForm
            disabled={state === "saving"}
            mode={secretDialogMode}
            secret={editingSecret}
            onChange={setEditingSecret}
            onSubmit={saveSecret}
          />
        ) : null}
      </AppDialog>
    </SystemPageShell>
  );
}

function SecretDetail({ insight, secret }: { insight?: SecretInsight; secret: AdminLlmSecret }) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-3">
      {insight?.provider && (
        <div className="grid gap-1 text-sm">
          <div className="font-medium">{t("modelServices.referencingProviders")}</div>
          <div className="text-muted-foreground wrap-anywhere">{insight.provider}</div>
        </div>
      )}
      <div className="grid gap-2">
        <div className="text-sm font-medium">{t("system.secrets.referencedModels")}</div>
        {insight?.referencedModels.map(model => {
          const status = model.model_enabled ? "enabled" : "disabled";
          return (
            <div key={model.model_profile_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm">
              <div className="min-w-0 wrap-anywhere">
                <div className="font-medium">{model.model_name}</div>
                <div className="text-muted-foreground">{model.service_name ?? t("modelServices.manualModels")}</div>
              </div>
              <StatusBadge status={status} label={systemStatusLabel(status)} />
            </div>
          );
        })}
        {!insight?.referencedModels.length && <EmptyState title={t("system.secrets.noReferences")} />}
      </div>
      {Object.keys(secret.metadata_json ?? {}).length > 0 && (
        <AppDisclosureSection title={t("modelServices.keyMetadata")}>
          <pre className="whitespace-pre-wrap wrap-anywhere text-xs">{JSON.stringify(secret.metadata_json, null, 2)}</pre>
        </AppDisclosureSection>
      )}
    </div>
  );
}

function buildSecretInsights(secrets: AdminLlmSecret[], references: AdminLlmSecretReference[]) {
  const referencesByKey = new Map<string, AdminLlmSecretReference[]>();
  for (const reference of references) {
    const rows = referencesByKey.get(reference.secret_ref) ?? [];
    rows.push(reference);
    referencesByKey.set(reference.secret_ref, rows);
  }
  const bySecretRef = new Map<string, SecretInsight>();
  for (const secret of secrets) {
    const rows = referencesByKey.get(secret.secret_ref) ?? [];
    const providers = new Set(rows.flatMap(row => row.service_name ? [row.service_name] : []));
    let health: SecretInsight["health"] = rows.length ? "healthy" : "unused";
    if (secret.secret_ref.startsWith("env:")) health = "environment";
    else if (!secret.has_secret) health = "missing";
    else if (secret.status !== "active") health = "inactive";
    bySecretRef.set(secret.secret_ref, {
      health,
      provider: [...providers].join(" · "),
      referencedModels: rows.filter(row => row.model_profile_id !== null),
    });
  }

  const healthy = Array.from(bySecretRef.values()).filter(
    (item) => item.health === "healthy",
  ).length;
  const missing = Array.from(bySecretRef.values()).filter(
    (item) => item.health === "missing",
  ).length;
  const inactive = Array.from(bySecretRef.values()).filter(
    (item) => item.health === "inactive",
  ).length;
  const unused = Array.from(bySecretRef.values()).filter(
    (item) => item.health === "unused",
  ).length;
  const chartData: AppBarChartDatum[] = [
    {
      label: i18n.t("system.secrets.chart.key"),
      healthy,
      missing,
      inactive,
      unused,
    },
  ];
  const chartSeries: AppBarChartSeries[] = [
    {
      key: "healthy",
      label: i18n.t("system.secrets.chart.healthy"),
      color: "var(--chart-1)",
    },
    {
      key: "missing",
      label: i18n.t("system.secrets.chart.missing"),
      color: "var(--chart-2)",
    },
    {
      key: "inactive",
      label: i18n.t("system.secrets.chart.inactive"),
      color: "var(--chart-3)",
    },
    {
      key: "unused",
      label: i18n.t("system.secrets.chart.unused"),
      color: "var(--chart-4)",
    },
  ];

  return {
    bySecretRef,
    chartData,
    chartSeries,
    riskySecrets: missing + inactive + unused,
  };
}

function formatCompactNumber(value: number) {
  return new Intl.NumberFormat(normalizeLanguage(i18n.resolvedLanguage || i18n.language), {
    notation: "compact",
    maximumFractionDigits: value >= 100 ? 1 : 2,
  }).format(value);
}

function SecretForm({
  disabled,
  mode,
  secret,
  onChange,
  onSubmit,
}: {
  disabled: boolean;
  mode: "create" | "edit";
  secret: SecretForm;
  onChange: React.Dispatch<React.SetStateAction<SecretForm | null>>;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <form
      id="admin-secret-form"
      onSubmit={(event) => void onSubmit(event)}
    >
      <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <AppDisclosureSection
        title={t("system.secrets.form.security")}
        description={t("system.secrets.form.securityDescription")}
      >
        <p className="text-sm leading-6 text-muted-foreground">
          {t("system.secrets.form.guidance")}
        </p>
      </AppDisclosureSection>
      <AppDisclosureSection title={t("system.secrets.form.content")}>
        <AppFieldGrid columns={1}>
          <FormField label={t("system.secrets.form.ref")}>
            <FormControl><Input
              value={secret.secret_ref}
              disabled={mode === "edit"}
              required
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? { ...current, secret_ref: event.target.value }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.secrets.form.value")}>
            <FormControl><Input
              type="password"
              value={secret.secret}
              required={mode === "create"}
              placeholder={t("system.secrets.form.placeholder")}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? { ...current, secret: event.target.value }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
          <FormField label={t("system.secrets.form.status")}>
            <FormControl><Input
              value={secret.status}
              onChange={(event) =>
                onChange((current) =>
                  current
                    ? { ...current, status: event.target.value }
                    : current,
                )
              }
            /></FormControl>
          </FormField>
        </AppFieldGrid>
      </AppDisclosureSection>
      </fieldset>
    </form>
  );
}

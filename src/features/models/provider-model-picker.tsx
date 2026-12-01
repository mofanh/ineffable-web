import { useMemo, useState, type ComponentProps } from "react";
import { RefreshCwIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppDialog, AppDialogFooter, AsyncButton, ErrorState, FormField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AdminPlan } from "@/lib/api/api-client";
import { cn } from "@/lib/utils";
import type { ConfigureService, ModelService } from "./api/model-services";

// Mirrors the Gateway selection limit while allowing existing larger selections to be edited.
const MAX_ENABLED_MODELS = 128;

export function ProviderModelPicker({
  service, models, planId, plans, planError, reloadPlans, pending, writable, error,
  onModelsChange, onPlanChange, onRefresh, onApply, onClose, onCloseAutoFocus,
}: {
  service: ModelService;
  models: ReadonlySet<string>;
  planId: string | null;
  plans?: readonly AdminPlan[];
  planError?: string;
  reloadPlans: () => void;
  pending: ConfigureService["action"] | null;
  writable: boolean;
  error?: string;
  onModelsChange: (models: ReadonlySet<string>) => void;
  onPlanChange: (planId: string | null) => void;
  onRefresh: () => void;
  onApply: () => void;
  onClose: () => void;
  onCloseAutoFocus: ComponentProps<typeof AppDialog>["onCloseAutoFocus"];
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const candidates = useMemo(() => [...new Map([
    ...service.models.map(id => [id, id] as const),
    ...service.candidates.map(({ id, name }) => [id, name || id] as const),
  ])], [service.models, service.candidates]);
  const query = search.trim().toLowerCase();
  const matches = candidates.filter(([id, name]) => id.toLowerCase().includes(query) || name.toLowerCase().includes(query));
  const unselected = matches.filter(([id]) => !models.has(id)).length;
  const allSelected = matches.length > 0 && unselected === 0;
  const limit = Math.max(MAX_ENABLED_MODELS, service.models.length);
  const bulkExceedsLimit = models.size + unselected > limit;
  const changed = (planId !== null && models.size > 0) ||
    models.size !== service.models.length || service.models.some(id => !models.has(id));
  const locked = pending !== null || !writable;

  function toggleMatches() {
    const next = new Set(models);
    for (const [id] of matches) {
      if (allSelected) next.delete(id);
      else next.add(id);
    }
    onModelsChange(next);
  }

  return (
    <AppDialog
      open
      title={t("modelServices.chooseModels")}
      description={service.name}
      maxWidth="sm"
      onOpenChange={open => { if (!open) onClose(); }}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={(
        <AppDialogFooter className="flex-nowrap justify-between px-4">
          <span role="status" className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">
            {t("modelServices.selectedModels", { count: models.size })}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="outline" disabled={pending !== null} onClick={onClose}>{t("common.cancel")}</Button>
            <AsyncButton type="button" disabled={locked || !changed} isLoading={pending === "select"}
              loadingLabel={t("modelServices.working")} onClick={onApply}>
              {t("modelServices.apply")}
            </AsyncButton>
          </div>
        </AppDialogFooter>
      )}
    >
      <div className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Input type="search" autoFocus className="min-w-32 flex-1"
            aria-label={t("modelServices.filter")} placeholder={t("modelServices.filter")}
            value={search} onChange={event => setSearch(event.target.value)} />
          <Button type="button" variant="ghost" size="sm" disabled={locked || matches.length === 0 || bulkExceedsLimit}
            onClick={toggleMatches}>
            {t(allSelected ? "modelServices.clearSelection" : "modelServices.selectAll")}
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" disabled={locked}
            aria-label={t(pending === "discover" ? "modelServices.fetching" : "modelServices.refreshModels")}
            title={t("modelServices.refreshModels")} onClick={onRefresh}>
            <RefreshCwIcon aria-hidden="true" className={cn(pending === "discover" && "animate-spin")} />
          </Button>
        </div>
        {bulkExceedsLimit && <p className="text-xs text-muted-foreground">{t("modelServices.selectionLimit", { count: limit })}</p>}
        {matches.length > 0 ? (
          <ul role="list" className="max-h-[min(270px,36dvh)] min-w-0 divide-y overflow-y-auto overscroll-contain rounded-lg border">
            {matches.map(([id, name]) => {
              const checked = models.has(id);
              return (
                <li key={id}>
                  <label className="flex min-h-9 items-center gap-2.5 px-3 py-1.5 has-enabled:cursor-pointer has-enabled:hover:bg-muted/50">
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={checked}
                      disabled={locked || (!checked && models.size >= limit)}
                      onChange={() => {
                        const next = new Set(models);
                        if (checked) next.delete(id);
                        else next.add(id);
                        onModelsChange(next);
                      }} />
                    <span className="min-w-0 text-sm wrap-anywhere">
                      {name}
                      {name !== id && <small className="block text-xs text-muted-foreground">{id}</small>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : (
          <p role="status" className="py-2 text-sm text-muted-foreground">
            {t(candidates.length ? "modelServices.noMatches" : "modelServices.empty")}
          </p>
        )}
        {plans && (
          <FormField label={t("modelServices.plan")}>
            <Select value={planId === null ? "unchanged" : "plan:" + planId}
              disabled={locked}
              onValueChange={value => onPlanChange(value === "unchanged" ? null : value.slice("plan:".length))}>
              <FormControl><SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger></FormControl>
              <SelectContent position="popper" align="start">
                <SelectItem value="unchanged">{t("modelServices.noGrant")}</SelectItem>
                {plans.map(plan => <SelectItem key={plan.id} value={"plan:" + plan.id}>{plan.display_name}</SelectItem>)}
              </SelectContent>
            </Select>
            {planError && <ErrorState error={planError} onRetry={reloadPlans} />}
          </FormField>
        )}
        {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>}
      </div>
    </AppDialog>
  );
}

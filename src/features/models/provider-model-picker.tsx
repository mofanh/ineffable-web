import { useState, type ComponentProps } from "react";
import { RefreshCwIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppDialog, AppDialogFooter, ErrorState, FormField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AdminPlan } from "@/lib/api/api-client";
import { cn } from "@/lib/utils";
import type { ProviderModelSelection } from "./model-provider-draft";

export function ProviderModelPicker({
  name, selection, limit, plans, planError, reloadPlans, loading, writable,
  error, onChange, onRefresh, onApply, onClose, onCloseAutoFocus,
}: {
  name: string;
  selection: ProviderModelSelection;
  limit: number;
  plans?: readonly AdminPlan[];
  planError?: string;
  reloadPlans: () => void;
  loading: boolean;
  writable: boolean;
  error?: string;
  onChange: (selection: ProviderModelSelection) => void;
  onRefresh: () => void;
  onApply: (selection: ProviderModelSelection) => void;
  onClose: () => void;
  onCloseAutoFocus: ComponentProps<typeof AppDialog>["onCloseAutoFocus"];
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const { models, planId, candidates } = selection;
  const query = search.trim().toLowerCase();
  const matches = candidates.filter(({ id, name }) => id.toLowerCase().includes(query) || name?.toLowerCase().includes(query));
  const unselected = matches.filter(({ id }) => !models.has(id)).length;
  const allSelected = matches.length > 0 && unselected === 0;
  const bulkExceedsLimit = models.size + unselected > limit;
  const locked = loading || !writable;

  function toggleMatches() {
    const next = new Set(models);
    for (const { id } of matches) {
      if (allSelected) next.delete(id);
      else next.add(id);
    }
    onChange({ ...selection, models: next });
  }

  return (
    <AppDialog
      open
      title={t("modelServices.chooseModels")}
      description={name}
      maxWidth="sm"
      onOpenChange={open => { if (!open) onClose(); }}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={(
        <AppDialogFooter className="flex-nowrap justify-between px-4">
          <span role="status" className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">
            {t("modelServices.selectedModels", { count: models.size })}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="outline" disabled={loading} onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="button" disabled={locked} onClick={() => onApply(selection)}>{t("modelServices.apply")}</Button>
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
            aria-label={t(loading ? "modelServices.fetching" : "modelServices.refreshModels")}
            title={t("modelServices.refreshModels")} onClick={onRefresh}>
            <RefreshCwIcon aria-hidden="true" className={cn(loading && "animate-spin")} />
          </Button>
        </div>
        {bulkExceedsLimit && <p className="text-xs text-muted-foreground">{t("modelServices.selectionLimit", { count: limit })}</p>}
        {matches.length > 0 ? (
          <ul role="list" className="max-h-[min(270px,36dvh)] min-w-0 divide-y overflow-y-auto overscroll-contain rounded-lg border">
            {matches.map(({ id, name, details, window_hint: hint }) => {
              const tokens = details?.context_window_tokens ?? hint?.tokens;
              const estimated = !details?.context_window_tokens && hint?.source === "estimated";
              const checked = models.has(id);
              return (
                <li key={id}>
                  <label className="flex min-w-0 items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50">
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={checked}
                      disabled={locked || (!checked && models.size >= limit)} onChange={event => {
                        const next = new Set(models);
                        if (event.target.checked) next.add(id);
                        else next.delete(id);
                        onChange({ ...selection, models: next });
                      }} />
                    <span className="min-w-0 wrap-anywhere">
                      {name || id}
                      {name && name !== id && <span className="block text-xs text-muted-foreground">{id}</span>}
                    </span>
                    {tokens && (
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums"
                        title={t("modelCenter.contextWindow")}>
                        {estimated ? t("modelCenter.estimatedWindow", { tokens }) : tokens}
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        ) : <p className="py-3 text-center text-sm text-muted-foreground">{t(query ? "modelServices.noMatches" : "modelServices.empty")}</p>}
        {plans && (
          <FormField label={t("modelServices.plan")}>
            <Select value={planId === null ? "unchanged" : "plan:" + planId}
              disabled={locked}
              onValueChange={value => onChange({ ...selection, planId: value === "unchanged" ? null : value.slice("plan:".length) })}>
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

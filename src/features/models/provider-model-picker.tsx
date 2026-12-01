import { useRef, useState, type ComponentProps } from "react";
import { RefreshCwIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppDialog, AppDialogFooter, ErrorState, FormField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AdminPlan } from "@/lib/api/api-client";
import { cn } from "@/lib/utils";
import type { Protocol } from "./api/model-services";
import type { ProviderModelSelection } from "./model-provider-draft";

// Mirrors the Gateway selection limit while allowing existing larger selections to be edited.
const MAX_ENABLED_MODELS = 128;

export function ProviderModelPicker({
  name, protocol, selection, activeCount, startWithManualEntry, plans, planError, reloadPlans, loading, writable,
  error, onChange, onRefresh, onApply, onClose, onCloseAutoFocus,
}: {
  name: string;
  protocol: Protocol;
  selection: ProviderModelSelection;
  activeCount: number;
  startWithManualEntry: boolean;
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
  const [manualOpen, setManualOpen] = useState(startWithManualEntry);
  const [manualId, setManualId] = useState("");
  const [manualError, setManualError] = useState("");
  const manualInput = useRef<HTMLInputElement>(null);
  const { models, planId, candidates } = selection;
  const query = search.trim().toLowerCase();
  const matches = candidates.filter(({ id, name }) => id.toLowerCase().includes(query) || name?.toLowerCase().includes(query));
  const unselected = matches.filter(({ id }) => !models.has(id)).length;
  const allSelected = matches.length > 0 && unselected === 0;
  const limit = Math.max(MAX_ENABLED_MODELS, activeCount);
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

  function selectionWithManualModel() {
    const entered = manualId.trim();
    if (!entered) return selection;
    const id = protocol === "gemini_api" ? entered.replace(/^models\//, "") : entered;
    if (!id || new TextEncoder().encode(id).length > 256 || /\p{Cc}/u.test(id)
      || (protocol === "gemini_api" && !/^[A-Za-z0-9_.-]+$/.test(id))) {
      setManualError(t("modelServices.invalidModelId"));
      return;
    }
    if (models.size >= limit && !models.has(id)) {
      setManualError(t("modelServices.selectionLimit", { count: limit }));
      return;
    }
    return {
      ...selection,
      models: new Set(models).add(id),
      candidates: candidates.some(candidate => candidate.id === id) ? candidates : [{ id }, ...candidates],
    };
  }

  return (
    <AppDialog
      open
      title={t("modelServices.chooseModels")}
      description={name}
      maxWidth="sm"
      onOpenChange={open => { if (!open) onClose(); }}
      onOpenAutoFocus={event => {
        if (!startWithManualEntry || !manualInput.current) return;
        event.preventDefault();
        manualInput.current.focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={(
        <AppDialogFooter className="flex-nowrap justify-between px-4">
          <span role="status" className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">
            {t("modelServices.selectedModels", { count: models.size })}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="outline" disabled={loading} onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="button" disabled={locked} onClick={() => {
              const next = selectionWithManualModel();
              if (next) onApply(next);
            }}>
              {t("modelServices.apply")}
            </Button>
          </div>
        </AppDialogFooter>
      )}
    >
      <div className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Input type="search" autoFocus={!startWithManualEntry} className="min-w-32 flex-1"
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
            {matches.map(({ id, name }) => {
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
                        onChange({ ...selection, models: next });
                      }} />
                    <span className="min-w-0 text-sm wrap-anywhere">
                      {name || id}
                      {name && name !== id && <small className="block text-xs text-muted-foreground">{id}</small>}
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
        {manualOpen ? (
          <form onSubmit={event => {
            event.preventDefault();
            if (locked || !manualId.trim()) return;
            const next = selectionWithManualModel();
            if (!next) return;
            onChange(next);
            setManualId("");
            setSearch("");
          }}>
            <FormField label={t("modelServices.upstreamModelId")} error={manualError}>
              <div className="flex items-center gap-2">
                <FormControl>
                  <Input ref={manualInput} autoFocus className="min-w-0" maxLength={protocol === "gemini_api" ? 263 : 256}
                    value={manualId} disabled={locked} spellCheck={false} onChange={event => {
                      setManualId(event.target.value);
                      setManualError("");
                    }} />
                </FormControl>
                <Button type="submit" variant="outline" disabled={locked || !manualId.trim()}>{t("modelServices.addModelId")}</Button>
              </div>
            </FormField>
          </form>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" disabled={locked}
            onClick={() => setManualOpen(true)}>{t("modelServices.addManualModel")}</Button>
        )}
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

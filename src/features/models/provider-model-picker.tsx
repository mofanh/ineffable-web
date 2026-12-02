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
import type { ModelCandidate, Protocol } from "./api/model-services";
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
  const [reasoningDraft, setReasoningDraft] = useState<{ model: ModelCandidate; ids: string; defaultEffort: string | null } | null>(null);
  const manualInput = useRef<HTMLInputElement>(null);
  const { models, planId, candidates } = selection;
  const query = search.trim().toLowerCase();
  const matches = candidates.filter(({ id, name }) => id.toLowerCase().includes(query) || name?.toLowerCase().includes(query));
  const unselected = matches.filter(({ id }) => !models.has(id)).length;
  const allSelected = matches.length > 0 && unselected === 0;
  const limit = Math.max(MAX_ENABLED_MODELS, activeCount);
  const bulkExceedsLimit = models.size + unselected > limit;
  const locked = loading || !writable;
  const effortIds = reasoningDraft?.ids.split(/[,，\n]/u).map(id => id.trim()).filter(Boolean) ?? [];
  const invalidEfforts = effortIds.length > 16 || new Set(effortIds).size !== effortIds.length ||
    effortIds.some(id => !/^[a-z][a-z0-9_-]{0,31}$/u.test(id));
  const defaultEffort = reasoningDraft?.defaultEffort && effortIds.includes(reasoningDraft.defaultEffort)
    ? reasoningDraft.defaultEffort : null;

  function updateModelSelection(next: Set<string>) {
    if (reasoningDraft && !next.has(reasoningDraft.model.id)) setReasoningDraft(null);
    onChange({ ...selection, models: next });
  }

  function toggleMatches() {
    const next = new Set(models);
    for (const { id } of matches) {
      if (allSelected) next.delete(id);
      else next.add(id);
    }
    updateModelSelection(next);
  }

  function applyReasoning() {
    if (!reasoningDraft || invalidEfforts || locked) return;
    onChange({
      ...selection,
      candidates: candidates.map(candidate => candidate.id === reasoningDraft.model.id
        ? { ...candidate, reasoning: { efforts: effortIds, default_effort: defaultEffort } }
        : candidate),
    });
    setReasoningDraft(null);
  }

  function selectionWithManualModel() {
    const entered = manualId.trim();
    if (!entered) return selection;
    const id = protocol === "gemini_api" ? entered.replace(/^models\//, "") : entered;
    if (!id || id.includes("\0")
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
            <Button type="button" disabled={locked || Boolean(reasoningDraft)} onClick={() => {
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
            {matches.map(candidate => {
              const { id, name, reasoning } = candidate;
              const checked = models.has(id);
              return (
                <li key={id} className="flex items-center gap-1 pr-1.5 hover:bg-muted/50">
                  <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 has-enabled:cursor-pointer">
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={checked}
                      disabled={locked || (!checked && models.size >= limit)}
                      onChange={() => {
                        const next = new Set(models);
                        if (checked) next.delete(id);
                        else next.add(id);
                        updateModelSelection(next);
                      }} />
                    <span className="min-w-0 text-sm wrap-anywhere">
                      {name || id}
                      {name && name !== id && <small className="block text-xs text-muted-foreground">{id}</small>}
                    </span>
                  </label>
                  {checked && <Button type="button" variant="ghost" size="xs" disabled={locked || Boolean(reasoningDraft)}
                    aria-label={t("modelServices.reasoningForModel", { model: name || id })}
                    className={cn("shrink-0 font-normal", reasoning?.efforts.length ? "text-foreground" : "text-muted-foreground")}
                    onClick={() => setReasoningDraft({
                      model: candidate,
                      ids: reasoning?.efforts.join(", ") ?? "",
                      defaultEffort: reasoning?.default_effort ?? null,
                    })}>
                    {t("modelServices.reasoningOptions")}
                  </Button>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p role="status" className="py-2 text-sm text-muted-foreground">
            {t(candidates.length ? "modelServices.noMatches" : "modelServices.empty")}
          </p>
        )}
        {reasoningDraft && (
          <section className="grid gap-2.5 rounded-lg border bg-muted/30 p-3">
            <h3 className="text-sm font-medium wrap-anywhere">
              {t("modelServices.reasoningForModel", { model: reasoningDraft.model.name || reasoningDraft.model.id })}
            </h3>
            <FormField label={t("modelServices.reasoningIds")}
              description={t("modelServices.reasoningIdsHint")}
              error={invalidEfforts ? t("modelServices.reasoningInvalid") : undefined}>
              <FormControl>
                <Input autoFocus value={reasoningDraft.ids} disabled={locked} maxLength={560} spellCheck={false}
                  placeholder="low, medium, high"
                  onChange={event => setReasoningDraft({ ...reasoningDraft, ids: event.target.value })} />
              </FormControl>
            </FormField>
            {!invalidEfforts && effortIds.length > 0 && <FormField label={t("modelServices.reasoningDefault")}>
              <Select value={defaultEffort ?? "__provider__"} disabled={locked}
                onValueChange={next => setReasoningDraft({ ...reasoningDraft, defaultEffort: next === "__provider__" ? null : next })}>
                <FormControl><SelectTrigger className="w-full"><SelectValue /></SelectTrigger></FormControl>
                <SelectContent position="popper" align="start">
                  <SelectItem value="__provider__">{t("modelServices.reasoningProviderDefault")}</SelectItem>
                  {effortIds.map(id => <SelectItem key={id} value={id}>{id}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>}
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setReasoningDraft(null)}>{t("common.cancel")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={locked || invalidEfforts} onClick={applyReasoning}>{t("common.save")}</Button>
            </div>
          </section>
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
                  <Input ref={manualInput} autoFocus className="min-w-0"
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

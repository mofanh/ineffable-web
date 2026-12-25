import { useState, type ReactNode } from "react";
import { ChevronRightIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import type { ModelCandidate, ModelCatalogDetails, Protocol } from "./api/model-services";
import type { ProviderModelSelection } from "./model-provider-draft";
import { ProviderModelReasoning } from "./provider-model-reasoning";

export const MAX_ENABLED_MODELS = 128;
const MAX_TOKEN_LIMIT = 2_147_483_647;
const emptyDetails: ModelCatalogDetails = {
  context_window_tokens: null,
  max_output_tokens: null,
  supports_vision: null,
};

export function ProviderModelCatalog({ selection, protocol, limit, disabled, actions, onChange }: {
  selection: ProviderModelSelection;
  protocol: Protocol;
  limit: number;
  disabled: boolean;
  actions: ReactNode;
  onChange: (selection: ProviderModelSelection) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [manualOpen, setManualOpen] = useState(false);
  const [manualId, setManualId] = useState("");
  const [manualError, setManualError] = useState("");
  const { candidates, models } = selection;
  const selected = candidates.filter(candidate => models.has(candidate.id));

  function setModelOpen(id: string, open: boolean) {
    setExpanded(current => {
      if (current.has(id) === open) return current;
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function changeModel(model: ModelCandidate) {
    onChange({ ...selection, candidates: candidates.map(candidate => candidate.id === model.id ? model : candidate) });
  }

  function addModel() {
    const entered = manualId.trim();
    const id = protocol === "gemini_api" ? entered.replace(/^models\//u, "") : entered;
    const hasControl = Array.from(id).some(character => {
      const code = character.charCodeAt(0);
      return code < 32 || (code >= 127 && code <= 159);
    });
    if (!id || new TextEncoder().encode(id).length > 256 || hasControl
      || (protocol === "gemini_api" && !/^[A-Za-z0-9_.-]+$/u.test(id))) {
      setManualError(t("modelServices.invalidModelId"));
      return;
    }
    if (models.size >= limit && !models.has(id)) {
      setManualError(t("modelServices.selectionLimit", { count: limit }));
      return;
    }
    onChange({
      ...selection,
      candidates: candidates.some(candidate => candidate.id === id) ? candidates : [...candidates, { id }],
      models: new Set(models).add(id),
    });
    setModelOpen(id, true);
    setManualId("");
    setManualOpen(false);
    setManualError("");
  }

  return (
    <section data-slot="provider-model-catalog" className="min-w-0 space-y-3 border-t pt-3" aria-label={t("modelServices.catalog")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{t("modelServices.catalog")}</span>
        <div className="flex flex-wrap items-center gap-1">{actions}</div>
      </div>
      {selected.length === 0 && (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
          {t("modelServices.noEnabledModels")}
        </p>
      )}
      {selected.map(model => {
        const details = model.details ?? emptyDetails;
        const modelLabel = model.name || model.id;
        const open = expanded.has(model.id);
        const setDetails = (patch: Partial<ModelCatalogDetails>) => changeModel({ ...model, details: { ...details, ...patch } });
        return (
          <Collapsible key={model.id} data-slot="provider-model-row" className="rounded-xl border"
            open={open} onOpenChange={next => setModelOpen(model.id, next)}>
            <div className="grid min-w-0 grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto_auto] items-center gap-1.5 p-2">
              <Input readOnly className="bg-background" aria-label={t("modelServices.upstreamModelId")}
                value={model.id} title={model.id} />
              <Input className="bg-background" maxLength={256} value={model.name ?? ""}
                placeholder={model.id} aria-label={t("modelServices.modelName")}
                onFocus={() => setModelOpen(model.id, true)}
                onChange={event => changeModel({ ...model, name: event.target.value })} />
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} className="group text-muted-foreground"
                  aria-label={t("modelServices.modelDetails", { model: modelLabel })}
                  title={t("modelServices.modelDetails", { model: modelLabel })}>
                  <ChevronRightIcon aria-hidden="true" className="size-4 transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none" />
                </Button>
              </CollapsibleTrigger>
              <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} className="text-muted-foreground hover:text-destructive"
                onClick={() => {
                  const next = new Set(models);
                  next.delete(model.id);
                  setModelOpen(model.id, false);
                  onChange({ ...selection, models: next });
                }} aria-label={t("modelServices.removeModel", { model: modelLabel })}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
            <CollapsibleContent className="space-y-3 px-3 pt-2 pb-3">
              <div className="grid gap-3 @min-[22rem]/provider-editor:grid-cols-2">
                <FormField label={t("modelCenter.contextWindow")}>
                  <FormControl>
                    <Input type="number" min={1} max={MAX_TOKEN_LIMIT} value={details.context_window_tokens ?? ""}
                      placeholder={model.window_hint && t(model.window_hint.source === "estimated"
                        ? "modelCenter.estimatedWindow" : "modelCenter.catalogWindow", { tokens: model.window_hint.tokens })}
                      onChange={event => setDetails({ context_window_tokens: event.target.value ? Number(event.target.value) : null })} />
                  </FormControl>
                </FormField>
                <FormField label={t("modelServices.maxOutputTokens")}>
                  <FormControl>
                    <Input type="number" min={1} max={MAX_TOKEN_LIMIT} value={details.max_output_tokens ?? ""}
                      onChange={event => setDetails({ max_output_tokens: event.target.value ? Number(event.target.value) : null })} />
                  </FormControl>
                </FormField>
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm text-muted-foreground">{t("modelServices.inputTypes")}</legend>
                <div className="flex flex-wrap gap-4 text-sm">
                  <label className="flex items-center gap-2 text-muted-foreground">
                    <input type="checkbox" className="size-4 accent-primary" checked disabled />
                    {t("modelServices.textInput")}
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" className="size-4 accent-primary" checked={details.supports_vision === true} disabled={disabled}
                      onChange={event => setDetails({ supports_vision: event.target.checked })} />
                    {t("modelServices.imageInput")}
                  </label>
                </div>
              </fieldset>
              <ProviderModelReasoning model={model} protocol={protocol} disabled={disabled} onChange={changeModel} />
            </CollapsibleContent>
          </Collapsible>
        );
      })}
      {manualOpen ? (
        <div className="flex flex-wrap items-start gap-2">
          <FormField label={t("modelServices.upstreamModelId")} error={manualError} className="min-w-36 flex-1">
            <div className="flex items-center gap-2">
              <FormControl>
                <Input autoFocus spellCheck={false} value={manualId} maxLength={256}
                  onChange={event => { setManualId(event.target.value); setManualError(""); }}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      addModel();
                    }
                  }} />
              </FormControl>
              <Button type="button" variant="outline" disabled={disabled || !manualId.trim()} onClick={addModel}>
                {t("modelServices.addModelId")}
              </Button>
            </div>
          </FormField>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setManualOpen(true)}>
          <PlusIcon aria-hidden="true" />{t("modelServices.addManualModel")}
        </Button>
      )}
    </section>
  );
}

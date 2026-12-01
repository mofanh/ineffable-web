import * as React from "react";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, ImagePlusIcon } from "lucide-react";

import { AsyncButton, ErrorState, FormField, ToggleField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AdminPlan } from "@/lib/api/api-client";
import { cn } from "@/lib/utils";
import { protocols, type ConfigureService, type ModelService, type Protocol, type ServiceScope } from "./api/model-services";
import { connectionChanged, providerPresets, type ProviderDraft, type ProviderPreset } from "./model-provider-draft";

export function ProviderEditor({ id, draft, pending, writable, modelHeading, scope, plans, planError, reloadPlans, keyReferenceReady, hasReferencedKey, keyReference, onChange, onAddProfile, onFetch, onApply, onClose }: {
  id: string;
  draft: ProviderDraft;
  pending: ConfigureService["action"] | null;
  writable: boolean;
  modelHeading: React.Ref<HTMLHeadingElement>;
  scope: ServiceScope;
  plans: readonly AdminPlan[];
  planError?: string;
  reloadPlans: () => void;
  keyReferenceReady: boolean;
  hasReferencedKey: boolean;
  keyReference?: React.ReactNode;
  onChange: (draft: ProviderDraft) => void;
  onAddProfile?: (kind: "manual" | "image", trigger: HTMLButtonElement) => void;
  onFetch: () => void;
  onApply: (service: ModelService) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = React.useState("");
  const [replacingKey, setReplacingKey] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const { service, preset } = draft;
  const custom = !service && !preset;
  const changed = connectionChanged(draft);
  const locked = pending !== null || (!writable && Boolean(service));
  const planOptions = plans.filter(plan => plan.enabled && !plan.archived_at);
  const candidates = new Map([
    ...(service?.models ?? []).map(model => [model, model] as const),
    ...(service?.candidates ?? []).map(model => [model.id, model.name || model.id] as const),
  ]);
  const query = search.trim().toLowerCase();
  const matches = [...candidates].filter(([id, name]) => (id + " " + name).toLowerCase().includes(query));
  const selectionChanged = service && (draft.planId || draft.models.size !== service.models.length ||
    service.models.some(model => !draft.models.has(model)));

  function selectPreset(next: ProviderPreset) {
    if (next === preset) return;
    onChange({ ...draft, ...providerPresets[next], preset: next, key: "" });
  }

  function selectCustom() {
    if (custom) return;
    onChange({ ...draft, preset: null, name: "", protocol: "openai_compatible", base: "", key: "" });
  }

  function submitConnection(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed && !URL.canParse(draft.base.trim())) {
      setDetailsOpen(true);
      return;
    }
    onFetch();
  }

  const connectionFields = (
    <div className="grid min-w-0 gap-3">
      <FormField label={t("modelServices.address")}>
        <FormControl>
          <Input className="bg-background" autoFocus={custom} type="url" required readOnly={Boolean(preset)}
            value={draft.base} onChange={event => onChange({ ...draft, base: event.target.value })} />
        </FormControl>
      </FormField>
      <div className="grid min-w-0 gap-3 @min-[26rem]/provider-editor:grid-cols-2">
        <FormField label={t("modelServices.protocol")}>
          <Select value={draft.protocol} disabled={locked || Boolean(preset)} onValueChange={(value: Protocol) => onChange({
            ...draft,
            protocol: value,
            base: draft.base === protocols[draft.protocol][1] ? protocols[value][1] : draft.base,
          })}>
            <FormControl><SelectTrigger className="w-full min-w-0 bg-background"><SelectValue /></SelectTrigger></FormControl>
            <SelectContent position="popper" align="start">
              {Object.entries(protocols).map(([value, [label]]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label={t("modelServices.name")}>
          <FormControl>
            <Input className="bg-background" maxLength={128} value={draft.name}
              onChange={event => onChange({ ...draft, name: event.target.value })} />
          </FormControl>
        </FormField>
      </div>
      {keyReferenceReady && !hasReferencedKey && service?.has_key && (
        <ToggleField label={t("modelServices.clearKey")} checked={draft.clearKey} disabled={locked}
          onCheckedChange={clearKey => onChange({ ...draft, clearKey, key: "" })} />
      )}
    </div>
  );

  return (
    <div id={id} data-slot="model-provider-editor"
      className={cn("@container/provider-editor grid min-w-0 gap-4 rounded-xl bg-muted/45 p-3 sm:p-4", service && "mx-2 mb-2")}>
      <form className="min-w-0" onSubmit={submitConnection}>
        <fieldset disabled={locked} className="grid min-w-0 gap-4">
          {!service && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label={t("modelServices.setupMode")}
                className="grid w-fit max-w-full grid-cols-2 gap-1 rounded-xl bg-muted px-1 py-1">
                <Button type="button" variant="ghost" aria-pressed={!custom}
                  onClick={custom ? () => selectPreset("openai") : undefined}
                  className="h-auto min-h-8 min-w-0 px-2.5 text-center whitespace-normal aria-pressed:bg-background aria-pressed:shadow-xs">
                  {t("modelServices.providerPresets")}
                </Button>
                <Button type="button" variant="ghost" aria-pressed={custom} onClick={selectCustom}
                  className="h-auto min-h-8 min-w-0 px-2.5 text-center whitespace-normal aria-pressed:bg-background aria-pressed:shadow-xs">
                  {t("modelServices.customApi")}
                </Button>
              </div>
              {onAddProfile && (
                <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog"
                  onClick={event => onAddProfile("image", event.currentTarget)}>
                  <ImagePlusIcon aria-hidden="true" />{t("modelServices.addImageModel")}
                </Button>
              )}
            </div>
          )}
          {preset && (
            <FormField className="w-full max-w-64" label={t("modelServices.provider")}>
              <Select value={preset} disabled={locked} onValueChange={selectPreset}>
                <FormControl><SelectTrigger className="w-full min-w-0 bg-background"><SelectValue /></SelectTrigger></FormControl>
                <SelectContent position="popper" align="start">
                  {Object.entries(providerPresets).map(([value, { name }]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          )}
          {custom && connectionFields}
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
                  className="bg-background"
                  autoFocus={Boolean(preset)}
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
          {!custom && (
            <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} disabled={locked} className="min-w-0 border-t pt-2">
              <CollapsibleTrigger asChild>
                <Button variant="ghost" className="group -ml-2 text-muted-foreground">
                  <ChevronDownIcon aria-hidden="true" className="size-4 -rotate-90 transition-transform group-data-[state=open]:rotate-0" />
                  {t("modelServices.connectionSettings")}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="min-w-0 pt-3">{connectionFields}</CollapsibleContent>
            </Collapsible>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onAddProfile && (custom || service) && (
              <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog" className="mr-auto"
                onClick={event => onAddProfile("manual", event.currentTarget)}>
                {t("modelServices.addManualModel")}
              </Button>
            )}
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              {!service && <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>}
              <AsyncButton
                type="submit"
                variant={changed ? "default" : "outline"}
                disabled={!writable || (!keyReferenceReady && Boolean(draft.key || draft.clearKey))}
                isLoading={pending === "create" || pending === "update" || pending === "discover"}
                loadingLabel={t("modelServices.working")}
              >
                {t(changed ? "modelServices.saveDiscover" : "modelServices.discover")}
              </AsyncButton>
            </div>
          </div>
        </fieldset>
      </form>
      {service && (
        <div className="min-w-0 space-y-3 border-t pt-4">
          <h3 ref={modelHeading} tabIndex={-1} className="text-sm font-semibold">{t("modelServices.catalog")}</h3>
          {candidates.size > 0 ? (
            <fieldset disabled={locked || changed} className="grid min-w-0 gap-3">
              <Input aria-label={t("modelServices.filter")} placeholder={t("modelServices.filter")} value={search} onChange={event => setSearch(event.target.value)} />
              <div className="max-h-56 overflow-y-auto overscroll-contain rounded-xl border bg-background">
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

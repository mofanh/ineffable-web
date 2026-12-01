import * as React from "react";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, EyeIcon, EyeOffIcon, ImagePlusIcon, PlusIcon } from "lucide-react";

import { AsyncButton, FormField, ToggleField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { protocols, type ConfigureService, type Protocol } from "./api/model-services";
import { connectionChanged, providerPresets, providerSelection, type ProviderDraft, type ProviderPreset } from "./model-provider-draft";

export function ProviderEditor({
  id, draft, pending, writable, keyReferenceReady, hasReferencedKey, keyReference,
  error, onChange, onAddImageModel, onFetch, onChooseModels, onSave, onClose,
}: {
  id: string;
  draft: ProviderDraft;
  pending: ConfigureService["action"] | "preview" | null;
  writable: boolean;
  keyReferenceReady: boolean;
  hasReferencedKey: boolean;
  keyReference?: React.ReactNode;
  error?: string;
  onChange: (draft: ProviderDraft) => void;
  onAddImageModel?: (trigger: HTMLButtonElement) => void;
  onFetch: (trigger: HTMLButtonElement) => void;
  onChooseModels: (trigger: HTMLButtonElement, manual: boolean) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [inactiveDraft, setInactiveDraft] = React.useState<ProviderDraft | null>(null);
  const [replacingKey, setReplacingKey] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [showKey, setShowKey] = React.useState(false);
  const [addressInvalid, setAddressInvalid] = React.useState(false);
  const { service, preset } = draft;
  const custom = !service && !preset;
  const selectedChanged = service && draft.selectionConfirmed && (Boolean(draft.planId) ||
    service.models.length !== draft.models.size || service.models.some(id => !draft.models.has(id)));
  const changed = connectionChanged(draft) || selectedChanged;
  const locked = pending !== null || (!writable && Boolean(service));
  const credentialLocked = !keyReferenceReady && Boolean(draft.key || draft.clearKey);
  const selected = draft.candidates.filter(candidate => draft.models.has(candidate.id));

  function selectPreset(next: ProviderPreset) {
    if (next === preset) return;
    setShowKey(false);
    setAddressInvalid(false);
    onChange({ ...draft, ...providerSelection(null), ...providerPresets[next], selectionConfirmed: false, preset: next, key: "" });
  }

  function changeMode(nextCustom: boolean) {
    if (nextCustom === custom) return;
    const next = inactiveDraft ?? {
      ...draft, ...providerSelection(null), selectionConfirmed: false,
      preset: null, name: "", protocol: "openai_compatible", base: "", key: "",
    };
    setInactiveDraft(draft);
    setShowKey(false);
    setAddressInvalid(false);
    onChange(next);
  }

  function validateAddress() {
    if (!URL.canParse(draft.base.trim())) {
      setAddressInvalid(true);
      setDetailsOpen(true);
      return false;
    }
    setShowKey(false);
    return true;
  }

  function changeRoute(base: string, protocol: Protocol) {
    const next = { ...draft, base, protocol };
    if (base.trim() === draft.base.trim() && protocol === draft.protocol) {
      onChange(next);
      return;
    }
    // A catalog from the previous address must not become the new provider's default.
    const restored = service && base.trim() === service.base_url && protocol === service.protocol;
    onChange({ ...next, ...providerSelection(restored ? service : null), selectionConfirmed: false });
  }

  const connectionFields = (
    <div className="grid min-w-0 gap-3">
      <FormField label={t("modelServices.address")} error={addressInvalid ? t("modelServices.invalidAddress") : undefined}>
        <FormControl>
          <Input className="bg-background" autoFocus={custom} type="url" required
            value={draft.base} onChange={event => {
              setAddressInvalid(false);
              changeRoute(event.target.value, draft.protocol);
            }} />
        </FormControl>
      </FormField>
      <div className="grid min-w-0 gap-3 @min-[26rem]/provider-editor:grid-cols-2">
        <FormField label={t("modelServices.protocol")}>
          <Select value={draft.protocol} disabled={locked} onValueChange={(value: Protocol) => {
            changeRoute(draft.base === protocols[draft.protocol][1] ? protocols[value][1] : draft.base, value);
          }}>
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
          onCheckedChange={clearKey => {
            setShowKey(false);
            onChange({ ...draft, clearKey, key: "" });
          }} />
      )}
    </div>
  );

  return (
    <div id={id} data-slot="model-provider-editor"
      className={cn("@container/provider-editor grid min-w-0 gap-4 rounded-xl bg-muted/45 p-3 sm:p-4", service && "mx-2 mb-2")}>
      <form className="min-w-0" onSubmit={event => {
        event.preventDefault();
        if (validateAddress()) onSave();
      }}>
        <fieldset disabled={locked} className="grid min-w-0 gap-4">
          {!service && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label={t("modelServices.setupMode")}
                className="grid w-fit max-w-full grid-cols-2 gap-1 rounded-xl bg-muted px-1 py-1">
                <Button type="button" variant="ghost" aria-pressed={!custom}
                  onClick={() => changeMode(false)}
                  className="h-auto min-h-8 min-w-0 px-2.5 text-center whitespace-normal aria-pressed:bg-background aria-pressed:shadow-xs">
                  {t("modelServices.providerPresets")}
                </Button>
                <Button type="button" variant="ghost" aria-pressed={custom} onClick={() => changeMode(true)}
                  className="h-auto min-h-8 min-w-0 px-2.5 text-center whitespace-normal aria-pressed:bg-background aria-pressed:shadow-xs">
                  {t("modelServices.customApi")}
                </Button>
              </div>
              {onAddImageModel && (
                <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog"
                  onClick={event => onAddImageModel(event.currentTarget)}>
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
                if (replacingKey) {
                  setShowKey(false);
                  onChange({ ...draft, key: "", clearKey: false });
                }
                setReplacingKey(!replacingKey);
              }}>
                {t(replacingKey ? "modelServices.cancelDedicatedKey" : "modelServices.useDedicatedKey")}
              </Button>
            </div>
          )}
          {keyReferenceReady && (!hasReferencedKey || replacingKey) && (
            <FormField label={t(hasReferencedKey ? "modelServices.dedicatedKey" : "modelServices.key")}
              description={hasReferencedKey ? t("modelServices.dedicatedKeyHint") : undefined}>
              <div className="relative">
                <FormControl>
                  <Input
                    className="bg-background pr-9"
                    autoFocus={Boolean(preset)}
                    type={showKey ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={1024}
                    disabled={draft.clearKey}
                    placeholder={!hasReferencedKey && service?.has_key ? t("modelServices.keepKey") : undefined}
                    value={draft.key}
                    onChange={event => {
                      if (!event.target.value) setShowKey(false);
                      onChange({ ...draft, key: event.target.value });
                    }}
                  />
                </FormControl>
                {draft.key && (
                  <Button type="button" variant="ghost" size="icon-sm"
                    className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground"
                    aria-label={t(showKey ? "modelServices.hideKey" : "modelServices.showKey")}
                    onClick={() => setShowKey(!showKey)}>
                    {showKey ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
                  </Button>
                )}
              </div>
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
          <div className="min-w-0 space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">{t("modelServices.catalog")}</span>
              <AsyncButton type="button" variant="outline" size="sm" disabled={!writable || credentialLocked}
                isLoading={pending === "preview"} loadingLabel={t("modelServices.fetching")}
                onClick={event => { if (validateAddress()) onFetch(event.currentTarget); }}>
                {t("modelServices.discover")}
              </AsyncButton>
            </div>
            {selected.length > 0 && (
              <ul role="list" className="max-h-28 overflow-y-auto divide-y rounded-lg border bg-background">
                {selected.map(model => (
                  <li key={model.id} className="px-3 py-1.5 text-sm wrap-anywhere">{model.name || model.id}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {draft.candidates.length > 0 && (
                <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog"
                  onClick={event => onChooseModels(event.currentTarget, false)}>
                  {t("modelServices.chooseModels")}
                </Button>
              )}
              <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog"
                onClick={event => onChooseModels(event.currentTarget, true)}>
                <PlusIcon aria-hidden="true" />
                {t("modelServices.addManualModel")}
              </Button>
            </div>
          </div>
          {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
            <AsyncButton type="submit" disabled={!writable || !changed || credentialLocked || (!service && selected.length === 0)}
              isLoading={pending === "create" || pending === "update"} loadingLabel={t("modelServices.working")}>
              {t("modelServices.saveProvider")}
            </AsyncButton>
          </div>
        </fieldset>
      </form>
    </div>
  );
}

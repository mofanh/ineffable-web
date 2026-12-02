import { useState } from "react";
import { ChevronDownIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { FormField, ToggleField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ModelReasoningOptions } from "@/lib/api/api-client";
import type { ModelCandidate, Protocol } from "./api/model-services";

const availableLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const standardLevels = ["low", "medium", "high"];
const geminiLevels = ["minimal", ...standardLevels];
const providerDefault = "__provider__";
const isOff = (level: string) => level === "off" || level === "none";

export function ProviderModelReasoning({ model, protocol, disabled, onChange }: {
  model: ModelCandidate;
  protocol: Protocol;
  disabled: boolean;
  onChange: (model: ModelCandidate) => void;
}) {
  const { t } = useTranslation();
  const [typing, setTyping] = useState<{ level: string; value: string } | null>(null);
  const [customLevel, setCustomLevel] = useState<string | null>(null);
  const options = model.reasoning ?? model.catalog_reasoning;
  const efforts = options?.efforts ?? [];
  const wireValues = options?.wire_values ?? {};
  const fixedValues = protocol === "gemini_api";
  const allowedLevels = fixedValues ? model.catalog_reasoning?.efforts ?? geminiLevels : availableLevels;
  const freeLevels = allowedLevels.filter(level => !efforts.includes(level) && (level !== "off" || !efforts.includes("none")));
  const nextLevel = freeLevels[0];
  const customId = customLevel?.trim() ?? "";
  const validCustom = /^[a-z][a-z0-9_-]{0,31}$/u.test(customId) && !efforts.includes(customId);
  const label = (id: string) => {
    if (id === "none" && efforts.includes("off")) return t("chat.composer.effort.explicitNone");
    return id === "none" || availableLevels.includes(id) ? t(`chat.composer.effort.${id}`) : id;
  };
  const valueFor = (id: string) => Object.hasOwn(wireValues, id) ? wireValues[id] : undefined;

  function updateReasoning(reasoning: ModelReasoningOptions) {
    onChange({ ...model, inherit_reasoning: undefined, reasoning });
  }

  function updateLevels(current: string, replacement?: string) {
    const next = replacement
      ? efforts.map(level => level === current ? replacement : level)
      : efforts.filter(level => level !== current);
    const wire = valueFor(current);
    const values = { ...wireValues };
    delete values[current];
    if (replacement === "off") {
      values.off = null;
    } else if (replacement && !fixedValues && !isOff(current) && !isOff(replacement)
      && typeof wire === "string" && wire !== current) {
      values[replacement] = wire;
    }
    updateReasoning({
      efforts: next,
      default_effort: options?.default_effort === current ? replacement ?? null : options?.default_effort,
      wire_values: Object.keys(values).length ? values : undefined,
    });
  }

  function setWireValue(level: string, input: string) {
    setTyping({ level, value: input });
    const value = input.trim();
    const values = { ...wireValues };
    if ((!value && level !== "off") || value === level) {
      delete values[level];
    } else {
      values[level] = value || null;
    }
    updateReasoning({
      efforts,
      default_effort: options?.default_effort,
      wire_values: Object.keys(values).length ? values : undefined,
    });
  }

  function toggleLevels(enabled: boolean) {
    setCustomLevel(null);
    if (!enabled) {
      updateReasoning({ efforts: [], default_effort: null });
    } else if (model.catalog_reasoning) {
      onChange({
        ...model,
        reasoning: undefined,
        inherit_reasoning: model.reasoning ? true : undefined,
      });
    } else {
      const supportsOff = protocol === "openai_compatible" || protocol === "openai_responses";
      updateReasoning({
        efforts: supportsOff ? ["off", ...standardLevels] : standardLevels,
        default_effort: null,
        wire_values: supportsOff ? { off: null } : undefined,
      });
    }
  }

  function addLevel(level: string) {
    updateReasoning({
      ...options,
      efforts: [...efforts, level],
      wire_values: level === "off" ? { ...wireValues, off: null } : options?.wire_values,
    });
    setCustomLevel(null);
  }

  return (
    <div className="grid gap-2">
      <ToggleField label={t("modelServices.reasoningOptions")} className="min-h-8 border-0 px-0 text-muted-foreground"
        checked={efforts.length > 0} disabled={disabled} onCheckedChange={toggleLevels} />
      {efforts.length > 0 && (
        <>
          {!model.reasoning && (
            <p className="text-xs text-muted-foreground">{t("modelServices.inheritedReasoning")}</p>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] items-center gap-x-2 gap-y-1.5"
            role="group" aria-label={t("modelServices.reasoningOptions")}>
            <span className="text-xs text-muted-foreground">{t("modelServices.reasoningLevel")}</span>
            <span className="col-span-2 text-xs text-muted-foreground">{t("modelServices.reasoningValue")}</span>
            {efforts.map((id, index) => {
              const wire = valueFor(id);
              const value = typing?.level === id ? typing.value : wire === undefined ? id : wire ?? "";
              return (
                <div key={index} className="contents">
                  <div className="relative min-w-0">
                    <select value={id} disabled={disabled}
                      className="h-8 w-full appearance-none truncate rounded-lg border border-input bg-background ps-2.5 pe-7 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      aria-label={t("modelServices.reasoningLevelAt", { number: index + 1 })}
                      onChange={event => updateLevels(id, event.target.value)}>
                      {[id, ...freeLevels].map(level => (
                        <option key={level} value={level}>{label(level)}</option>
                      ))}
                    </select>
                    <ChevronDownIcon aria-hidden="true" className="pointer-events-none absolute end-2 top-2 size-4 text-muted-foreground" />
                  </div>
                  <Input type="text" className="bg-background font-mono" disabled={disabled || fixedValues} spellCheck={false}
                    maxLength={64} value={value}
                    placeholder={t("modelServices.reasoningOmitted")}
                    aria-label={t("modelServices.reasoningValueFor", { level: label(id) })}
                    onChange={event => setWireValue(id, event.target.value)}
                    onBlur={() => setTyping(null)} />
                  <Button type="button" variant="ghost" size="icon-sm" disabled={disabled}
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={t("modelServices.removeReasoningLevel", { level: label(id) })} onClick={() => updateLevels(id)}>
                    <Trash2Icon aria-hidden="true" />
                  </Button>
                </div>
              );
            })}
          </div>
          {efforts.length < 16 && (
            <div className="flex flex-wrap items-end gap-2">
              {nextLevel && (
                <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => addLevel(nextLevel)}>
                  <PlusIcon aria-hidden="true" />{t("modelServices.addReasoningLevel")}
                </Button>
              )}
              {!fixedValues && customLevel === null && (
                <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setCustomLevel("")}>
                  {t("modelServices.customReasoningLevel")}
                </Button>
              )}
              {customLevel !== null && (
                <FormField label={t("modelServices.reasoningId")} className="min-w-40 flex-1">
                  <div className="flex items-center gap-1.5">
                    <FormControl>
                      <Input autoFocus spellCheck={false} disabled={disabled} maxLength={32} value={customLevel}
                        onChange={event => setCustomLevel(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            if (validCustom) addLevel(customId);
                          }
                        }} />
                    </FormControl>
                    <Button type="button" variant="outline" size="sm" disabled={disabled || !validCustom}
                      onClick={() => addLevel(customId)}>{t("modelServices.addModelId")}</Button>
                    <Button type="button" variant="ghost" size="sm" disabled={disabled}
                      onClick={() => setCustomLevel(null)}>{t("common.cancel")}</Button>
                  </div>
                </FormField>
              )}
            </div>
          )}
          <FormField label={t("modelServices.reasoningDefault")} className="mt-1 max-w-64">
            <Select value={options?.default_effort ?? providerDefault} disabled={disabled}
              onValueChange={id => {
                if (id === providerDefault || efforts.includes(id)) {
                  updateReasoning({ ...options, efforts, default_effort: id === providerDefault ? null : id });
                }
              }}>
              <FormControl><SelectTrigger className="w-full bg-background"><SelectValue /></SelectTrigger></FormControl>
              <SelectContent position="popper" align="start">
                <SelectItem value={providerDefault}>{t("modelServices.reasoningProviderDefault")}</SelectItem>
                {efforts.map(id => <SelectItem key={id} value={id}>{label(id)}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        </>
      )}
      {model.reasoning && (
        <Button type="button" variant="ghost" size="sm" className="w-fit" disabled={disabled}
          onClick={() => {
            setCustomLevel(null);
            onChange({ ...model, reasoning: undefined, inherit_reasoning: true });
          }}>
          {t("modelServices.restoreReasoning")}
        </Button>
      )}
    </div>
  );
}

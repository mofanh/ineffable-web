import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { FormField, ToggleField } from "@/components/app";
import { FormControl } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ModelCandidate } from "./api/model-services";

const defaultLevels = ["low", "medium", "high"];
const knownLevels = new Set(["off", "none", "minimal", ...defaultLevels, "xhigh", "max"]);

export function ProviderModelReasoning({ model, disabled, onChange }: {
  model: ModelCandidate;
  disabled: boolean;
  onChange: (model: ModelCandidate) => void;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [customId, setCustomId] = useState("");
  const automatic = model.catalog_reasoning;
  const options = model.reasoning ?? automatic;
  const efforts = options?.efforts ?? [];
  const levels = [...new Set([...(automatic?.efforts ?? defaultLevels), ...efforts])];
  const label = (id: string) => knownLevels.has(id) ? t(`chat.composer.effort.${id}`) : id;
  const validCustom = /^[a-z][a-z0-9_-]{0,31}$/u.test(customId.trim())
    && !efforts.includes(customId.trim()) && efforts.length < 16;

  function setLevels(next: string[]) {
    const currentDefault = options?.default_effort;
    onChange({
      ...model,
      inherit_reasoning: undefined,
      reasoning: { efforts: next, default_effort: currentDefault && next.includes(currentDefault) ? currentDefault : null },
    });
  }

  function addCustom() {
    if (!validCustom) return;
    setLevels([...efforts, customId.trim()]);
    setCustomId("");
    setAdding(false);
  }

  return (
    <div className="grid gap-2 border-t pt-2">
      <ToggleField label={t("modelServices.reasoningOptions")} className="border-0 px-0"
        checked={efforts.length > 0} disabled={disabled}
        onCheckedChange={enabled => {
          setAdding(false);
          setLevels(enabled ? automatic?.efforts ?? defaultLevels : []);
        }} />
      {efforts.length > 0 && (
        <>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("modelServices.reasoningOptions")}>
            {levels.map(id => {
              const checked = efforts.includes(id);
              return (
                <Button key={id} type="button" size="sm" variant={checked ? "secondary" : "outline"}
                  aria-pressed={checked} disabled={disabled || (!checked && efforts.length >= 16)}
                  onClick={() => setLevels(checked ? efforts.filter(effort => effort !== id) : [...efforts, id])}>
                  {label(id)}
                </Button>
              );
            })}
            {!adding && efforts.length < 16 && (
              <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setAdding(true)}>
                <PlusIcon aria-hidden="true" />{t("modelServices.addReasoningLevel")}
              </Button>
            )}
          </div>
          {adding && (
            <div className="flex flex-wrap items-end gap-2">
              <FormField label={t("modelServices.reasoningId")} className="min-w-32 flex-1">
                <FormControl>
                  <Input autoFocus spellCheck={false} maxLength={32} value={customId} disabled={disabled}
                    onChange={event => setCustomId(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        addCustom();
                      }
                    }} />
                </FormControl>
              </FormField>
              <Button type="button" variant="outline" disabled={disabled || !validCustom} onClick={addCustom}>
                {t("modelServices.addModelId")}
              </Button>
            </div>
          )}
          <FormField label={t("modelServices.reasoningDefault")}>
            <Select value={options?.default_effort ?? "__provider__"} disabled={disabled}
              onValueChange={id => onChange({
                ...model, inherit_reasoning: undefined,
                reasoning: { efforts, default_effort: id === "__provider__" ? null : id },
              })}>
              <FormControl><SelectTrigger className="w-full bg-background"><SelectValue /></SelectTrigger></FormControl>
              <SelectContent position="popper" align="start">
                <SelectItem value="__provider__">{t("modelServices.reasoningProviderDefault")}</SelectItem>
                {efforts.map(id => <SelectItem key={id} value={id}>{label(id)}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        </>
      )}
      {model.reasoning && (
        <Button type="button" variant="ghost" size="sm" className="w-fit" disabled={disabled}
          onClick={() => onChange({ ...model, reasoning: undefined, inherit_reasoning: true })}>
          {t("modelServices.restoreReasoning")}
        </Button>
      )}
    </div>
  );
}

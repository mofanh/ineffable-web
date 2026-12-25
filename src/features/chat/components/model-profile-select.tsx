import { useMemo, type Ref } from "react"
import { useTranslation } from "react-i18next"
import { BotIcon } from "lucide-react"
import { modelChoiceLabel } from "@/features/models/api/model-services"
import type { ModelProfile } from "@/lib/api/api-client"
import { ComposerSingleSelect, type ComposerSingleSelectHandle, type ComposerSingleSelectOption } from "./composer-single-select"

export type SelectableModelProfile = Pick<ModelProfile,
  "id" | "display_name" | "service" | "usable" | "reasoning" | "supports_reasoning" | "supports_tool_calls" | "supports_vision">

const DEFAULT_EFFORT = "__default_effort__"
const translatedEfforts = new Set(["off", "none", "minimal", "low", "medium", "high", "xhigh", "max"])

export function ModelProfileSelect({
  profiles, value, loaded, loading, disabled, error, onRefresh, unavailableLabel, onValueChange,
  reasoningEffort, onReasoningEffortChange, className, ref,
}: {
  profiles: SelectableModelProfile[]
  value: string
  loaded: boolean
  loading?: boolean
  disabled?: boolean
  error?: string | null
  onRefresh?: () => void
  unavailableLabel?: string
  onValueChange: (value: string) => void
  reasoningEffort?: string
  onReasoningEffortChange?: (effort?: string) => void
  className?: string
  ref?: Ref<ComposerSingleSelectHandle>
}) {
  const { t } = useTranslation()
  const options = useMemo(() => {
    const available = profiles.filter(profile => profile.usable !== false)
    const hasServices = available.some(profile => profile.service)
    const rows: ComposerSingleSelectOption[] = available.map(profile => ({
      value: profile.id,
      label: profile.display_name || profile.id,
      detailLabel: modelChoiceLabel(profile),
      group: profile.service
        ? {
          id: `${profile.service.scope}:${profile.service.id}`,
          label: `${profile.service.name} · ${t(`modelServices.${profile.service.scope}`)}`,
        }
        : hasServices ? { id: "other", label: t("chat.composer.otherModels") } : undefined,
      searchText: [
        profile.id,
        profile.supports_reasoning && t("chat.composer.modelReasoning"),
        profile.supports_tool_calls && t("chat.composer.modelTools"),
        profile.supports_vision && t("modelCenter.capabilities.vision"),
      ].filter(Boolean).join(" "),
    }))
    if (value && !rows.some(row => row.value === value)) {
      rows.unshift({
        value,
        label: loaded ? unavailableLabel ?? t("interaction.unavailableModel") : t("chat.composer.modelUnconfirmed"),
        disabled: true,
      })
    }
    return rows
  }, [loaded, profiles, t, unavailableLabel, value])

  const selected = profiles.find(profile => profile.id === value && profile.usable !== false)
  const reasoning = selected?.reasoning
  const levels = reasoning?.efforts ?? []
  const effortLabel = (effort: string) => {
    if (effort === "none" && levels.includes("off")) return t("chat.composer.effort.explicitNone")
    return translatedEfforts.has(effort) ? t(`chat.composer.effort.${effort}`) : effort
  }
  const effortOptions: ComposerSingleSelectOption[] = [
    {
      value: DEFAULT_EFFORT,
      label: reasoning?.default_effort
        ? t("chat.composer.defaultReasoningWithLevel", { level: effortLabel(reasoning.default_effort) })
        : t("chat.composer.defaultReasoning"),
    },
    ...levels.map(effort => ({ value: effort, label: effortLabel(effort) })),
  ]
  if (reasoningEffort && !levels.includes(reasoningEffort)) {
    effortOptions.push({ value: reasoningEffort, label: t("chat.composer.reasoningUnavailable"), disabled: true })
  }
  const secondaryChoice = selected && onReasoningEffortChange && (levels.length > 0 || reasoningEffort)
    ? {
        label: t("chat.composer.reasoningEffort"),
        value: reasoningEffort ?? DEFAULT_EFFORT,
        options: effortOptions,
        onValueChange: (effort: string) => onReasoningEffortChange(effort === DEFAULT_EFFORT ? undefined : effort),
      }
    : undefined

  return <ComposerSingleSelect
    ref={ref}
    compact
    disabled={disabled}
    value={value}
    options={options}
    icon={<BotIcon className="size-3.5 shrink-0 text-muted-foreground @[480px]/chat-composer:hidden" />}
    label={t("chat.composer.modelPickerLabel")}
    placeholder={t(loaded ? "chat.composer.noModelSelected" : "chat.composer.model")}
    emptyLabel={t(options.length ? "chat.composer.noMatchingModels" : "chat.composer.noAvailableModels")}
    searchPlaceholder={t("chat.composer.modelSearch")}
    clearSearchLabel={t("chat.composer.clearModelSearch")}
    loading={loading}
    loadingLabel={t("chat.composer.catalogLoading")}
    error={error}
    onRetry={onRefresh}
    retryLabel={t("common.retry")}
    onOpenChange={open => { if (open) onRefresh?.() }}
    onValueChange={next => { if (value !== next) onValueChange(next) }}
    secondaryChoice={secondaryChoice}
    summaryLabel={t("chat.composer.model")}
    backLabel={t("chat.composer.backToModelOptions")}
    className={className}
  />
}

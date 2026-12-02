import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { BotIcon } from "lucide-react"
import { modelChoiceLabel } from "@/features/models/api/model-services"
import type { ModelProfile } from "@/lib/api/api-client"
import { ComposerSingleSelect, type ComposerSingleSelectOption } from "./composer-single-select"

export type SelectableModelProfile = Pick<ModelProfile,
  "id" | "display_name" | "service" | "usable" | "supports_reasoning" | "supports_tool_calls" | "supports_vision">

export function ModelProfileSelect({ profiles, value, loaded, loading, error, onRefresh, unavailableLabel, onValueChange, className }: {
  profiles: SelectableModelProfile[]
  value: string
  loaded: boolean
  loading?: boolean
  error?: string | null
  onRefresh?: () => void
  unavailableLabel?: string
  onValueChange: (value: string) => void
  className?: string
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

  return <ComposerSingleSelect
    compact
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
    onValueChange={onValueChange}
    className={className}
  />
}

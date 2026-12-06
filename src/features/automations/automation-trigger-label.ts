import type { Automation } from "@/lib/api/api-client"
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n"

// Match the Gateway's precedence when both interval fields exist.
export function automationIntervalSeconds(spec: Record<string, unknown>) {
  for (const [value, scale] of [[spec?.interval_seconds, 1], [spec?.interval_minutes, 60]] as const) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value * scale
  }
  return null
}

export function automationTriggerLabel(automation: Automation) {
  if (automation.trigger_kind === "manual")
    return i18n.t("automation.trigger.manualTrigger")
  if (
    automation.trigger_kind === "once" &&
    typeof automation.trigger_spec?.run_at === "string"
  ) {
    return i18n.t("automation.trigger.onceAt", {
      date: new Date(automation.trigger_spec.run_at).toLocaleString(
        normalizeLanguage(i18n.resolvedLanguage || i18n.language),
      ),
    })
  }
  if (automation.trigger_kind === "interval") {
    const seconds = automationIntervalSeconds(automation.trigger_spec)
    if (!seconds) return i18n.t("automation.interval.fixed")
    return seconds % 60 === 0
      ? i18n.t("automation.interval.everyMinutes", { minutes: seconds / 60 })
      : i18n.t("automation.interval.everySeconds", { seconds })
  }
  if (automation.trigger_kind === "calendar") {
    const frequency =
      typeof automation.trigger_spec?.frequency === "string"
        ? automation.trigger_spec.frequency
        : "daily"
    const time =
      typeof automation.trigger_spec?.time === "string"
        ? automation.trigger_spec.time
        : i18n.t("automation.trigger.scheduled")
    const timezone =
      typeof automation.trigger_spec?.timezone === "string"
        ? automation.trigger_spec.timezone
        : "UTC"
    const frequencyLabel =
      frequency === "daily"
        ? i18n.t("automation.trigger.daily")
        : frequency === "weekly"
          ? i18n.t("automation.trigger.weekly")
          : frequency === "monthly"
            ? i18n.t("automation.trigger.monthly")
            : frequency
    return `${frequencyLabel} · ${time} · ${timezone}`
  }
  return automation.trigger_kind
}

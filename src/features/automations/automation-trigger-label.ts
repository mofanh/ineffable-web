import type { Automation } from "@/lib/api/api-client"
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n"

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
    const minutes =
      typeof automation.trigger_spec?.interval_minutes === "number"
        ? automation.trigger_spec.interval_minutes
        : typeof automation.trigger_spec?.interval_seconds === "number"
          ? Math.round(automation.trigger_spec.interval_seconds / 60)
          : null
    return minutes
      ? i18n.t("automation.interval.everyMinutes", { minutes })
      : i18n.t("automation.interval.fixed")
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

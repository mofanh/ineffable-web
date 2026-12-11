import type { Automation } from "@/lib/api/api-client"
import { automationIntervalSeconds } from "./automation-trigger-label"
import { buildOnceRunAt, defaultOnceDateTime, normalizeTimeValue, parseOnceRunAt } from "./automation-date-time"

export const INTERVAL_OPTIONS = [
  { value: "15", labelKey: "automation.interval.every15Minutes" },
  { value: "30", labelKey: "automation.interval.every30Minutes" },
  { value: "60", labelKey: "automation.interval.hourly" },
  { value: "180", labelKey: "automation.interval.every3Hours" },
  { value: "360", labelKey: "automation.interval.every6Hours" },
  { value: "720", labelKey: "automation.interval.every12Hours" },
  { value: "1440", labelKey: "automation.interval.daily" },
  { value: "custom", labelKey: "automation.interval.custom" },
  { value: "seconds", labelKey: "automation.interval.seconds" },
]

const INTERVAL_VALUES = new Set(INTERVAL_OPTIONS.map((option) => option.value))
export const WEEKDAY_OPTIONS = [
  { value: 1, labelKey: "automation.weekdays.monday" },
  { value: 2, labelKey: "automation.weekdays.tuesday" },
  { value: 3, labelKey: "automation.weekdays.wednesday" },
  { value: 4, labelKey: "automation.weekdays.thursday" },
  { value: 5, labelKey: "automation.weekdays.friday" },
  { value: 6, labelKey: "automation.weekdays.saturday" },
  { value: 7, labelKey: "automation.weekdays.sunday" },
]

function numberArray(value: unknown) {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item))
}

export function initialForm(automation: Automation | null) {
  if (!automation) return {
    fresh_conversation: false,
    name: "", description: "", message: "", trigger_kind: "manual", ...defaultOnceDateTime(),
    interval_preset: "60", interval_minutes: "60", interval_seconds: "60", calendar_frequency: "daily", calendar_time: "09:00:00",
    calendar_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    calendar_weekdays: [1, 2, 3, 4, 5], calendar_month_days: "1",
  }
  const onceDateTime = parseOnceRunAt(automation.trigger_spec?.run_at)
  const seconds = automationIntervalSeconds(automation.trigger_spec) ?? 3600
  const intervalMinutes = String(seconds / 60)
  const calendarWeekdays = numberArray(automation.trigger_spec?.weekdays)
  const calendarMonthDays = numberArray(automation.trigger_spec?.month_days)
  return {
    fresh_conversation: automation.fresh_conversation ?? false,
    name: automation.name,
    description: automation.description || "",
    message: automation.message,
    trigger_kind: automation.trigger_kind || "manual",
    ...onceDateTime,
    interval_preset: seconds % 60 !== 0 ? "seconds" : INTERVAL_VALUES.has(intervalMinutes) ? intervalMinutes : "custom",
    interval_minutes: intervalMinutes,
    interval_seconds: String(seconds),
    calendar_frequency:
      typeof automation.trigger_spec?.frequency === "string"
        ? automation.trigger_spec.frequency
        : "daily",
    calendar_time:
      typeof automation.trigger_spec?.time === "string"
        ? normalizeTimeValue(automation.trigger_spec.time)
        : "09:00:00",
    calendar_timezone:
      typeof automation.trigger_spec?.timezone === "string"
        ? automation.trigger_spec.timezone
        : "UTC",
    calendar_weekdays: calendarWeekdays.length
      ? calendarWeekdays
      : [1, 2, 3, 4, 5],
    calendar_month_days: calendarMonthDays.length
      ? calendarMonthDays.join(", ")
      : "1",
  }
}

export function buildTriggerSpec(form: ReturnType<typeof initialForm>, originalRunAt: unknown) {
  if (form.trigger_kind === "once")
    return { run_at: buildOnceRunAt(form.once_date, form.once_time, originalRunAt) }
  if (form.trigger_kind === "interval")
    return form.interval_preset === "seconds" ? { interval_seconds: Number(form.interval_seconds) } : { interval_minutes: Number(form.interval_minutes) }
  if (form.trigger_kind === "calendar") {
    const spec: Record<string, unknown> = {
      timezone: form.calendar_timezone || "UTC",
      frequency: form.calendar_frequency || "daily",
      time: form.calendar_time.length === 5 ? form.calendar_time + ":00" : form.calendar_time,
    }
    if (form.calendar_frequency === "weekly") {
      spec.weekdays = form.calendar_weekdays.length
        ? form.calendar_weekdays
        : [1]
    }
    if (form.calendar_frequency === "monthly") {
      const monthDays = form.calendar_month_days
        .split(",")
        .map((value) => Number(value.trim()))
        .filter(
          (value) => Number.isInteger(value) && value >= 1 && value <= 31,
        )
      spec.month_days = monthDays.length ? monthDays : [1]
    }
    return spec
  }
  return {}
}

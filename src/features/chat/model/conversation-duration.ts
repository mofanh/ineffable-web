import { getCurrentLocale } from "@/lib/i18n/i18n"

export function formatConversationDuration(ms: number | null | undefined, exact = false) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null
  const locale = getCurrentLocale()
  const format = (value: number, unit: string) => new Intl.NumberFormat(locale, {
    style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1,
  }).format(value)
  if (ms < 1_000) return format(ms, "millisecond")
  if (ms < 60_000) {
    const seconds = ms / 1_000
    return format(exact || seconds < 10 ? seconds : Math.round(seconds), "second")
  }
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  if (hours > 0) return `${format(hours, "hour")} ${format(minutes, "minute")}`
  const seconds = Math.floor((ms % 60_000) / 1_000)
  return `${format(minutes, "minute")} ${format(seconds, "second")}`
}

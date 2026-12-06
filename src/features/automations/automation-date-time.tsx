import * as React from "react"
import { CalendarClock } from "lucide-react"
import { DayPicker } from "react-day-picker"
import { Popover as PopoverPrimitive } from "radix-ui"
import { useTranslation } from "react-i18next"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n"

function padNumber(value: number) {
  return String(value).padStart(2, "0")
}

function clampTimePart(value: number, max: number) {
  if (!Number.isFinite(value)) return 0
  return Math.min(max, Math.max(0, Math.trunc(value)))
}

export function normalizeTimeValue(timeValue: string) {
  const [rawHour = "0", rawMinute = "0", rawSecond = "0"] = timeValue.split(":")
  const hour = clampTimePart(Number(rawHour), 23)
  const minute = clampTimePart(Number(rawMinute), 59)
  const second = clampTimePart(Number(rawSecond), 59)
  return `${padNumber(hour)}:${padNumber(minute)}:${padNumber(second)}`
}

function updateTimePart(
  timeValue: string,
  part: "hour" | "minute" | "second",
  value: string,
) {
  const [hour, minute, second] = normalizeTimeValue(timeValue).split(":")
  const nextValue = Number(value)
  const next = {
    hour,
    minute,
    second,
    [part]: padNumber(clampTimePart(nextValue, part === "hour" ? 23 : 59)),
  }
  return `${next.hour}:${next.minute}:${next.second}`
}

export function defaultOnceDateTime() {
  const date = new Date()
  date.setMinutes(Math.ceil(date.getMinutes() / 15) * 15, 0, 0)
  if (date.getTime() <= Date.now()) {
    date.setMinutes(date.getMinutes() + 15)
  }
  return {
    once_date: `${date.getFullYear()}-${padNumber(date.getMonth() + 1)}-${padNumber(date.getDate())}`,
    once_time: `${padNumber(date.getHours())}:${padNumber(date.getMinutes())}:00`,
  }
}

export function parseOnceRunAt(runAt: unknown) {
  if (typeof runAt !== "string") return defaultOnceDateTime()
  const date = new Date(runAt)
  if (Number.isNaN(date.getTime())) return defaultOnceDateTime()
  return {
    once_date: `${date.getFullYear()}-${padNumber(date.getMonth() + 1)}-${padNumber(date.getDate())}`,
    once_time: `${padNumber(date.getHours())}:${padNumber(date.getMinutes())}:${padNumber(date.getSeconds())}`,
  }
}

export function buildOnceRunAt(dateValue: string, timeValue: string, original: unknown) {
  const date = new Date(`${dateValue}T${normalizeTimeValue(timeValue)}`)
  if (Number.isNaN(date.getTime())) return ""
  const fraction = typeof original === "string" ? /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i.exec(original)?.[1] : undefined
  return fraction ? date.toISOString().replace(".000Z", "." + fraction + "Z") : date.toISOString()
}

function parseLocalDate(dateValue: string) {
  const [year, month, day] = dateValue.split("-").map(Number)
  if (!year || !month || !day) return undefined
  const date = new Date(year, month - 1, day)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function formatLocalDateValue(date: Date) {
  return `${date.getFullYear()}-${padNumber(date.getMonth() + 1)}-${padNumber(date.getDate())}`
}

function formatDateTimeLabel(dateValue: string, timeValue: string) {
  const date = parseLocalDate(dateValue)
  if (!date) return i18n.t("automation.trigger.chooseDateTime")
  const locale = normalizeLanguage(i18n.resolvedLanguage || i18n.language)
  const formattedDate = new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date)
  return `${formattedDate} · ${timeValue}`
}

export function DateTimePicker({
  dateValue,
  timeValue,
  onChange,
}: {
  dateValue: string
  timeValue: string
  onChange: (next: { once_date?: string; once_time?: string }) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const selectedDate = parseLocalDate(dateValue)
  const label = formatDateTimeLabel(dateValue, timeValue)
  const [hour, minute, second] = normalizeTimeValue(timeValue).split(":")

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild><FormControl>
        <button
          type="button"
          aria-label={`${t("automation.form.runAt")}: ${label}`}
          className="border-input bg-background hover:bg-muted/60 flex h-11 w-full items-center justify-between gap-3 rounded-md border px-3 text-left text-sm transition-colors"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-md border border-border">
              <CalendarClock className="text-muted-foreground size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{label}</span>
              <span className="text-muted-foreground block text-xs">
                {t("automation.dateTime.onceLabel")}
              </span>
            </span>
          </span>
          <span className="text-muted-foreground shrink-0 text-xs">
            {t("automation.dateTime.modify")}
          </span>
        </button>
      </FormControl></PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={8}
          className="bg-popover text-popover-foreground z-[70] w-[min(calc(100vw-2rem),360px)] rounded-xl border border-border p-3 shadow-xl outline-none"
        >
          <DayPicker
            mode="single"
            selected={selectedDate}
            onSelect={(date) => {
              if (!date) return
              onChange({ once_date: formatLocalDateValue(date) })
            }}
            weekStartsOn={1}
            classNames={{
              root: "w-full",
              months: "space-y-4",
              month: "space-y-3",
              month_caption: "flex h-8 items-center justify-center",
              caption_label: "text-sm font-medium",
              nav: "absolute inset-x-3 top-3 flex items-center justify-between",
              button_previous:
                "flex size-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-muted",
              button_next:
                "flex size-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-muted",
              month_grid: "w-full border-collapse",
              weekdays: "grid grid-cols-7",
              weekday:
                "text-muted-foreground flex h-8 items-center justify-center text-xs font-normal",
              week: "grid grid-cols-7",
              day: "p-0 text-center text-sm",
              day_button:
                "mx-auto flex size-9 items-center justify-center rounded-md text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected:
                "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary",
              today: "[&>button]:border [&>button]:border-primary/40",
              outside: "text-muted-foreground/40",
              disabled: "pointer-events-none opacity-40",
            }}
          />

          <div className="mt-3 grid gap-3 border-t border-border pt-3">
            <div>
              <p className="text-sm font-medium">
                {t("automation.dateTime.time")}
              </p>
              <p className="text-muted-foreground text-xs">
                {t("automation.dateTime.timeDescription")}
              </p>
            </div>

            <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-end gap-2">
              <TimeNumberField
                label={t("automation.dateTime.hour")}
                value={hour}
                max={23}
                onChange={(value) =>
                  onChange({
                    once_time: updateTimePart(timeValue, "hour", value),
                  })
                }
              />
              <span className="text-muted-foreground pb-2 text-lg font-medium">
                :
              </span>
              <TimeNumberField
                label={t("automation.dateTime.minute")}
                value={minute}
                max={59}
                onChange={(value) =>
                  onChange({
                    once_time: updateTimePart(timeValue, "minute", value),
                  })
                }
              />
              <span className="text-muted-foreground pb-2 text-lg font-medium">
                :
              </span>
              <TimeNumberField
                label={t("automation.dateTime.second")}
                value={second}
                max={59}
                onChange={(value) =>
                  onChange({
                    once_time: updateTimePart(timeValue, "second", value),
                  })
                }
              />
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[0, 15, 30, 45].map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    onChange({
                      once_time: `${hour}:${padNumber(value)}:${second}`,
                    })
                  }
                >
                  :{padNumber(value)}
                </Button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onChange(defaultOnceDateTime())}
              >
                {t("automation.dateTime.nextSlot")}
              </Button>
              <Button type="button" onClick={() => setOpen(false)}>
                {t("automation.dateTime.apply")}
              </Button>
            </div>
          </div>
          <PopoverPrimitive.Arrow className="fill-popover" />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

function TimeNumberField({
  label,
  value,
  max,
  onChange,
}: {
  label: string
  value: string
  max: number
  onChange: (value: string) => void
}) {
  return (
    <label className="grid gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Input
        type="number"
        min={0}
        max={max}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => onChange(event.target.value)}
        className="h-10 text-center font-mono text-base"
      />
    </label>
  )
}

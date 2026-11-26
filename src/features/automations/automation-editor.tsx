import * as React from "react"
import { useTranslation } from "react-i18next"

import { AppDialog, AppDialogFooter, AsyncButton, ErrorState, FormField, FormSection, Notice } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { RuntimeConfigurationFields as AutomationRuntimeFields } from "@/features/chat/components/runtime-configuration-fields"
import { createAutomation, updateAutomation, type Automation, type AutomationRuntimeConfig } from "@/lib/api/api-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache"
import { useActionScope } from "@/lib/app/use-action-scope"
import { notify } from "@/lib/app/notifications"
import { buildOnceRunAt, DateTimePicker, defaultOnceDateTime, normalizeTimeValue, parseOnceRunAt } from "./automation-date-time"

const INTERVAL_OPTIONS = [
  { value: "15", labelKey: "automation.interval.every15Minutes" },
  { value: "30", labelKey: "automation.interval.every30Minutes" },
  { value: "60", labelKey: "automation.interval.hourly" },
  { value: "180", labelKey: "automation.interval.every3Hours" },
  { value: "360", labelKey: "automation.interval.every6Hours" },
  { value: "720", labelKey: "automation.interval.every12Hours" },
  { value: "1440", labelKey: "automation.interval.daily" },
  { value: "custom", labelKey: "automation.interval.custom" },
]

const INTERVAL_VALUES = new Set(INTERVAL_OPTIONS.map((option) => option.value))
const WEEKDAY_OPTIONS = [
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

function initialForm(automation: Automation | null) {
  if (!automation) return {
    name: "", description: "", message: "", trigger_kind: "manual", ...defaultOnceDateTime(),
    interval_preset: "60", interval_minutes: "60", calendar_frequency: "daily", calendar_time: "09:00:00",
    calendar_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    calendar_weekdays: [1, 2, 3, 4, 5], calendar_month_days: "1",
  }
  const onceDateTime = parseOnceRunAt(automation.trigger_spec?.run_at)
  const intervalMinutes =
    typeof automation.trigger_spec?.interval_minutes === "number"
      ? String(automation.trigger_spec.interval_minutes)
      : typeof automation.trigger_spec?.interval_seconds === "number"
        ? String(
            Math.max(
              1,
              Math.round(automation.trigger_spec.interval_seconds / 60),
            ),
          )
        : "60"
  const calendarWeekdays = numberArray(automation.trigger_spec?.weekdays)
  const calendarMonthDays = numberArray(automation.trigger_spec?.month_days)
  return {
    name: automation.name,
    description: automation.description || "",
    message: automation.message,
    trigger_kind: automation.trigger_kind || "manual",
    ...onceDateTime,
    interval_preset: INTERVAL_VALUES.has(intervalMinutes)
      ? intervalMinutes
      : "custom",
    interval_minutes: intervalMinutes,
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
        : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    calendar_weekdays: calendarWeekdays.length
      ? calendarWeekdays
      : [1, 2, 3, 4, 5],
    calendar_month_days: calendarMonthDays.length
      ? calendarMonthDays.join(", ")
      : "1",

  }
}

export function AutomationEditor({ automation, inline = false, close }: {
  automation: Automation | null
  inline?: boolean
  close(): void
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { conversations } = useConversationSession()
  const [form, setForm] = React.useState(() => initialForm(automation))
  const [runtimeConfig, setRuntimeConfig] = React.useState<AutomationRuntimeConfig | null>(() => automation ? automation.runtime_config : {
    model_profile_id: "", workspace_id: null, sandbox: null, capability_exposure: { mode: "smart" },
  })
  const [conversationTarget, setConversationTarget] = React.useState(automation?.conversation_id ?? "__new__")
  const [createUncertain, setCreateUncertain] = React.useState(false)
  const [conflict, setConflict] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const hasRevision = !automation || (Number.isSafeInteger(automation.revision) && automation.revision >= 0)
  const submitting = React.useRef(false)
  const captureScope = useActionScope(JSON.stringify([currentSessionId, automation?.id]))
  const instance = React.useId()
  const fieldId = (name: string) => (inline ? instance : "automation") + "-" + name

  function buildTriggerSpec() {
    if (form.trigger_kind === "once")
      return { run_at: buildOnceRunAt(form.once_date, form.once_time) }
    if (form.trigger_kind === "interval")
      return { interval_minutes: Number(form.interval_minutes) || 60 }
    if (form.trigger_kind === "calendar") {
      const spec: Record<string, unknown> = {
        timezone: form.calendar_timezone || "UTC",
        frequency: form.calendar_frequency || "daily",
        time: normalizeTimeValue(form.calendar_time),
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

  async function handleSaveAutomation(event: React.FormEvent) {
    event.preventDefault()
    if (!accessToken || submitting.current || !hasRevision || conflict || createUncertain || !runtimeConfig?.model_profile_id) return
    const isCurrent = captureScope()
    submitting.current = true
    setSaving(true)
    setError(null)
    try {
      const payload = { runtime_config: runtimeConfig, name: form.name, description: form.description,
        message: form.message, trigger_kind: form.trigger_kind, trigger_spec: buildTriggerSpec() }
      const { automation: saved } = automation
        ? await updateAutomation(accessToken, automation.id, { ...payload, expected_revision: automation.revision })
        : await createAutomation(accessToken, { ...payload, ...(conversationTarget === "__new__" ? {} : { conversation_id: conversationTarget }) })
      invalidateApiResourceCache(["automations", currentSessionId])
      invalidateApiResourceCache(["automation", currentSessionId, saved.id])
      if (!isCurrent()) return
      notify.success({ title: t("automation.feedback.saved"), description: form.name })
      close()
    } catch (caught) {
      if (!isCurrent()) return
      const failure = normalizeAppError(caught, { fallbackMessage: t("automation.feedback.saveFailed") })
      if (automation && [401, 403, 404, 409].includes(failure.status ?? 0)) {
        if (failure.status === 409) setConflict(true)
        invalidateApiResourceCache(["automation", currentSessionId, automation.id])
        invalidateApiResourceCache(["automations", currentSessionId])
      }
      if (!automation) {
        const rejected = ["validation", "unauthorized", "forbidden", "not_found"].includes(failure.kind)
          || failure.status === 409 || failure.status === 429
        setCreateUncertain(!rejected)
      }
      setError(failure.message)
    } finally {
      submitting.current = false
      if (isCurrent()) setSaving(false)
    }
  }

  const footer = <AppDialogFooter>
    <Button type="button" variant="outline" disabled={saving} onClick={close}>{t("automation.form.cancel")}</Button>
    <AsyncButton type="submit" form={fieldId("edit-form")} isLoading={saving} loadingLabel={t("automation.form.saving")}
      disabled={!hasRevision || conflict || createUncertain || !runtimeConfig?.model_profile_id}>{t("automation.form.save")}</AsyncButton>
  </AppDialogFooter>
  const title = t(automation ? "automation.form.editTitle" : "automation.form.createTitle")
  if (!accessToken) return null
  const fields = (
    <form
      id={fieldId("edit-form")}
      className="@container/automation-editor space-y-5"
      onSubmit={handleSaveAutomation}
    >
      <ErrorState error={conflict || !hasRevision ? t("automation.form.revisionConflict") : error} />
      {createUncertain && <Notice tone="warning">{t("automation.form.verifyCreation")}</Notice>}
      <fieldset disabled={saving} className="contents">
      <FormSection className="space-y-4">
        {!automation && <FormField label={t("automation.form.conversation")} description={t("automation.form.conversationHint")}>
          <Select value={conversationTarget} onValueChange={setConversationTarget}>
            <FormControl><SelectTrigger className="w-full"><SelectValue /></SelectTrigger></FormControl>
            <SelectContent><SelectItem value="__new__">{t("automation.form.newConversation")}</SelectItem>
              {conversations.map((conversation) => <SelectItem key={conversation.id} value={conversation.id}>{conversation.title}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>}
        <FormField
          htmlFor={fieldId("name")}
          label={t("automation.form.name")}
        >
          <FormControl><Input
            id={fieldId("name")}
            className="h-10"
            placeholder={t("automation.form.namePlaceholder")}
            value={form.name}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                name: event.target.value,
              }))
            }
            required
          /></FormControl>
        </FormField>
        <FormField
          htmlFor={fieldId("description")}
          label={t("automation.form.description")}
        >
          <FormControl><Input
            id={fieldId("description")}
            className="h-10"
            placeholder={t("automation.form.descriptionPlaceholder")}
            value={form.description}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                description: event.target.value,
              }))
            }
          /></FormControl>
        </FormField>
        <FormField
          htmlFor={fieldId("message")}
          label={t("automation.form.message")}
          description={t("automation.form.messageDescription")}
        >
          <FormControl><Textarea
            id={fieldId("message")}
            placeholder={t("automation.form.messagePlaceholder")}
            value={form.message}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                message: event.target.value,
              }))
            }
            rows={6}
            required
          /></FormControl>
        </FormField>
        {runtimeConfig ? <AutomationRuntimeFields key={automation?.id ?? "new"} accessToken={accessToken} conversationId={conversationTarget === "__new__" ? "" : conversationTarget} value={runtimeConfig} onChange={setRuntimeConfig} /> : null}
        <FormField label={t("automation.form.triggerType")}>
          <Select
            value={form.trigger_kind}
            onValueChange={(value) =>
              setForm((current) => ({
                ...current,
                trigger_kind: value,
                ...(value === "once" && !current.once_date
                  ? defaultOnceDateTime()
                  : {}),
              }))
            }
          >
            <FormControl><SelectTrigger className="h-10 w-full">
              <SelectValue placeholder={t("automation.form.chooseTriggerType")} />
            </SelectTrigger></FormControl>
            <SelectContent>
              <SelectItem value="manual">
                {t("automation.form.manualOnly")}
              </SelectItem>
              <SelectItem value="once">{t("automation.form.once")}</SelectItem>
              <SelectItem value="interval">
                {t("automation.form.interval")}
              </SelectItem>
              <SelectItem value="calendar">
                {t("automation.form.calendar")}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </FormSection>
      {form.trigger_kind === "once" ? (
        <FormField
          label={t("automation.form.runAt")}
          description={t("automation.form.runAtDescription")}
        >
          <DateTimePicker
            dateValue={form.once_date}
            timeValue={form.once_time}
            onChange={(next) =>
              setForm((current) => ({ ...current, ...next }))
            }
          />
        </FormField>
      ) : null}
      {form.trigger_kind === "interval" ? (
        <FormField label={t("automation.form.runInterval")} group>
          <div className="grid gap-2 @min-[32rem]/automation-editor:grid-cols-[1fr_160px]">
            <Select
              value={form.interval_preset}
              onValueChange={(value) =>
                setForm((current) => ({
                  ...current,
                  interval_preset: value,
                  interval_minutes:
                    value === "custom" ? current.interval_minutes : value,
                }))
              }
            >
              <SelectTrigger aria-label={t("automation.form.chooseInterval")} className="h-10 w-full">
                <SelectValue placeholder={t("automation.form.chooseInterval")} />
              </SelectTrigger>
              <SelectContent>
                {INTERVAL_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.interval_preset === "custom" ? (
              <Input
                className="h-10"
                type="number"
                min="1"
                aria-label={t("automation.form.minutes")} placeholder={t("automation.form.minutes")}
                value={form.interval_minutes}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    interval_minutes: event.target.value,
                  }))
                }
                required
              />
            ) : null}
          </div>
        </FormField>
      ) : null}
      {form.trigger_kind === "calendar" ? (
        <FormField
          label={t("automation.form.calendarPlan")}
          description={t("automation.form.calendarDescription")} group
        >
          <div className="grid gap-2 @min-[32rem]/automation-editor:grid-cols-3">
            <Select
              value={form.calendar_frequency}
              onValueChange={(value) =>
                setForm((current) => ({
                  ...current,
                  calendar_frequency: value,
                }))
              }
            >
              <SelectTrigger aria-label={t("automation.form.chooseFrequency")} className="h-10 w-full">
                <SelectValue placeholder={t("automation.form.chooseFrequency")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">{t("automation.trigger.daily")}</SelectItem>
                <SelectItem value="weekly">{t("automation.trigger.weekly")}</SelectItem>
                <SelectItem value="monthly">{t("automation.trigger.monthly")}</SelectItem>
              </SelectContent>
            </Select>
            <Input
              className="h-10"
              aria-label={t("automation.dateTime.time")} placeholder="09:00:00"
              value={form.calendar_time}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  calendar_time: event.target.value,
                }))
              }
              required
            />
            <Input
              className="h-10"
              aria-label={t("chat.header.timezone")} placeholder="Asia/Shanghai"
              value={form.calendar_timezone}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  calendar_timezone: event.target.value,
                }))
              }
              required
            />
          </div>
          {form.calendar_frequency === "weekly" ? (
            <div className="flex flex-wrap gap-2">
              {WEEKDAY_OPTIONS.map((weekday) => {
                const selected = form.calendar_weekdays.includes(
                  weekday.value,
                )
                return (
                  <Button
                    key={weekday.value}
                    type="button"
                    size="sm"
                    variant={selected ? "default" : "outline"}
                    onClick={() =>
                      setForm((current) => ({
                        ...current,
                        calendar_weekdays: selected
                          ? current.calendar_weekdays.filter(
                              (value) => value !== weekday.value,
                            )
                          : [
                              ...current.calendar_weekdays,
                              weekday.value,
                            ].sort((a, b) => a - b),
                      }))
                    }
                  >
                    {t(weekday.labelKey)}
                  </Button>
                )
              })}
            </div>
          ) : null}
          {form.calendar_frequency === "monthly" ? (
            <Input
              className="h-10"
              placeholder={t("automation.form.monthlyDays")}
              value={form.calendar_month_days}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  calendar_month_days: event.target.value,
                }))
              }
              required
            />
          ) : null}
        </FormField>
      ) : null}
      </fieldset>
    </form>
  )
  if (inline) return <section className="grid gap-4 p-4" aria-label={title}>
    <h2 className="font-semibold">{title}</h2>{fields}{footer}
  </section>
  return <AppDialog open title={title} description={t("automation.form.dialogDescription")} footer={footer}
    onOpenChange={open => { if (!open && !submitting.current) close() }}>{fields}</AppDialog>
}

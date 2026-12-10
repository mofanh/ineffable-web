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
import { type Automation } from "@/lib/api/api-client"
import { useActionScope } from "@/lib/app/use-action-scope"
import { notify } from "@/lib/app/notifications"
import { INTERVAL_OPTIONS, WEEKDAY_OPTIONS } from "./automation-form"
import { AutomationDraft } from "./automation-draft"
import { DateTimePicker, defaultOnceDateTime } from "./automation-date-time"

export function AutomationEditor({ automation, shared, inline = false, close, onCloseAutoFocus }: {
  automation: Automation | null
  shared?: AutomationDraft
  inline?: boolean
  close(): void
  onCloseAutoFocus?: React.ComponentProps<typeof AppDialog>["onCloseAutoFocus"]
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { conversations } = useConversationSession()
  const [local] = React.useState(() => shared ?? new AutomationDraft(automation, currentSessionId))
  const draft = shared ?? local
  const { form, runtimeConfig, conversationTarget, saving, conflict, createUncertain, error } =
    React.useSyncExternalStore(draft.subscribe, draft.getSnapshot)
  const { setForm, setRuntimeConfig, setConversationTarget, hasRevision } = draft
  const captureScope = useActionScope(JSON.stringify([currentSessionId, automation?.id]))
  const instance = React.useId()
  const fieldId = (name: string) => (inline ? instance : "automation") + "-" + name

  async function handleSaveAutomation(event: React.FormEvent) {
    event.preventDefault()
    if (!accessToken) return
    const isCurrent = captureScope()
    if (!await draft.save(accessToken)) return
    if (isCurrent()) notify.success({ title: t("automation.feedback.saved"), description: form.name })
    if (shared || isCurrent()) close()
  }

  const footer = <AppDialogFooter className={inline ? undefined : "max-md:px-4 max-md:pb-[max(0.5rem,env(safe-area-inset-bottom))]"}>
    <Button type="button" variant="outline" className={inline ? undefined : "max-md:h-11"} disabled={saving} onClick={close}>{t("automation.form.cancel")}</Button>
    <AsyncButton type="submit" form={fieldId("edit-form")} isLoading={saving} loadingLabel={t("automation.form.saving")}
      className={inline ? undefined : "max-md:h-11"}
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
      <fieldset disabled={saving} className="min-w-0 space-y-5">
      <FormSection className="space-y-4">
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
        {!automation && <FormField label={t("automation.form.conversation")} description={t("automation.form.conversationHint")}>
          <Select value={conversationTarget} onValueChange={setConversationTarget}>
            <FormControl><SelectTrigger className="w-full"><SelectValue /></SelectTrigger></FormControl>
            <SelectContent><SelectItem value="__new__">{t("automation.form.newConversation")}</SelectItem>
              {conversations.map((conversation) => <SelectItem key={conversation.id} value={conversation.id}>{conversation.title}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>}
        <FormField label={t("automationTarget.label")}>
          <Select value={form.fresh_conversation ? "fresh" : "reuse"} onValueChange={value => setForm(current => ({ ...current, fresh_conversation: value === "fresh" }))}>
            <FormControl><SelectTrigger className="w-full"><SelectValue /></SelectTrigger></FormControl>
            <SelectContent>
              <SelectItem value="reuse">{t("automationTarget.reuse")}</SelectItem>
              <SelectItem value="fresh">{t("automationTarget.fresh")}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </FormSection>
      <FormSection title={t("automation.form.schedule")}>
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
                    value === "custom" || value === "seconds" ? current.interval_minutes : value,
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
            {["custom", "seconds"].includes(form.interval_preset) ? (
              <Input
                className="h-10"
                type="number"
                min="1"
                aria-label={t(form.interval_preset === "seconds" ? "automation.interval.seconds" : "automation.form.minutes")}
                placeholder={t(form.interval_preset === "seconds" ? "automation.interval.seconds" : "automation.form.minutes")}
                value={form.interval_preset === "seconds" ? form.interval_seconds : form.interval_minutes}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    [current.interval_preset === "seconds" ? "interval_seconds" : "interval_minutes"]: event.target.value,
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
      </FormSection>
        {runtimeConfig ? <AutomationRuntimeFields key={automation?.id ?? "new"} accessToken={accessToken} conversationId={conversationTarget === "__new__" ? "" : conversationTarget} value={runtimeConfig} onChange={setRuntimeConfig} /> : null}
      </fieldset>
    </form>
  )
  if (inline) return <section className="grid gap-4 p-4" aria-label={title}>
    <h2 className="font-semibold">{title}</h2>{fields}{footer}
  </section>
  return <AppDialog open fullscreenOnMobile title={title} description={t("automation.form.dialogDescription")} footer={footer}
    onCloseAutoFocus={onCloseAutoFocus}
    onOpenChange={open => { if (!open && !draft.snapshot.saving) close() }}>{fields}</AppDialog>
}

import type { SetStateAction } from "react"
import { createAutomation, updateAutomation, type Automation, type AutomationRuntimeConfig } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { automationEntry, applyRule, refreshConflictedRule, removeRule } from "./automation-resources"
import { i18n } from "@/lib/i18n/i18n"
import { buildTriggerSpec, initialForm } from "./automation-form"

type Form = ReturnType<typeof initialForm>
type State = {
  form: Form
  runtimeConfig: AutomationRuntimeConfig | null
  conversationTarget: string
  saving: boolean
  conflict: boolean
  createUncertain: boolean
  error: string | null
}

// A tab can unmount while its draft or PATCH is still owned by this conversation.
export class AutomationDraft {
  readonly automation: Automation | null
  private readonly session: string | null
  readonly initial: Form
  readonly hasRevision: boolean
  revision = 0
  private alive = true
  private saved = false
  private listeners = new Set<() => void>()
  private state: State
  constructor(automation: Automation | null, session: string | null) {
    this.automation = automation
    this.session = session
    this.initial = initialForm(automation)
    this.hasRevision = !automation || (Number.isSafeInteger(automation.revision) && automation.revision >= 0)
    this.state = {
      form: this.initial, conversationTarget: automation?.conversation_id ?? "__new__",
      runtimeConfig: automation ? automation.runtime_config : { model_profile_id: "", workspace_id: null, sandbox: null, capability_exposure: { mode: "smart" } },
      saving: false, createUncertain: false, conflict: false, error: null,
    }
  }
  get snapshot() { return this.state }
  getSnapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  get dirty() {
    return !this.saved && (JSON.stringify(this.initial) !== JSON.stringify(this.state.form) ||
      (!!this.automation && JSON.stringify(this.state.runtimeConfig) !== JSON.stringify(this.automation.runtime_config)))
  }
  private write(patch: Partial<State>) {
    if (!this.alive) return
    this.state = { ...this.state, ...patch }
    for (const notify of this.listeners) notify()
  }
  private edit(patch: Partial<State>) {
    if (this.state.saving || !this.alive) return
    this.saved = false
    this.revision++
    this.write(patch)
  }
  setForm = (change: SetStateAction<Form>) => this.edit({ form: typeof change === "function" ? change(this.state.form) : change })
  setRuntimeConfig = (value: AutomationRuntimeConfig) => this.edit({ runtimeConfig: value })
  setConversationTarget = (value: string) => this.edit({ conversationTarget: value })
  dispose() {
    this.alive = false
    this.listeners.clear()
  }

  async save(token: string): Promise<boolean> {
    const { form, runtimeConfig, conversationTarget, saving, conflict, createUncertain } = this.state
    const rule = this.automation
    if (!this.alive || saving || conflict || createUncertain || !this.hasRevision || !runtimeConfig?.model_profile_id) return false
    const calendar = form.trigger_kind === "calendar"
    const monthDays = form.calendar_month_days.split(",").map(value => value.trim())
    if (calendar && (!form.calendar_timezone.trim() ||
      (form.calendar_frequency === "monthly" && !monthDays.every(day => /^\d{1,2}$/.test(day) && Number(day) >= 1 && Number(day) <= 31)) ||
      (form.calendar_frequency === "weekly" && !form.calendar_weekdays.length))) {
      this.write({ error: i18n.t("error.validation") })
      return false
    }
    const interval = Number(form.interval_preset === "seconds" ? form.interval_seconds : form.interval_minutes)
    if (!form.name.trim() || !form.message.trim() || (form.trigger_kind === "interval" && (!Number.isSafeInteger(interval) || interval < 1))) {
      this.write({ error: i18n.t("error.validation") })
      return false
    }
    if (form.trigger_kind === "calendar" && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(form.calendar_time)) {
      this.write({ error: i18n.t("automation.form.invalidTime") })
      return false
    }
    const ownsSession = captureAuthSession(token)
    const readRevision = rule ? automationEntry(this.session, rule.id).revision : undefined
    const originalRunAt = rule?.trigger_kind === "once" ? rule.trigger_spec.run_at : undefined
    const triggerSpec = buildTriggerSpec(form, originalRunAt)
    if (form.trigger_kind === "once" && !triggerSpec.run_at) {
      this.write({ error: i18n.t("error.validation") })
      return false
    }
    const triggerChanged = form.trigger_kind !== this.initial.trigger_kind ||
      JSON.stringify(triggerSpec) !== JSON.stringify(buildTriggerSpec(this.initial, originalRunAt))
    const trigger = { trigger_kind: form.trigger_kind, trigger_spec: triggerSpec }
    this.write({ saving: true, error: null })
    try {
      const { automation: saved } = rule
        ? await updateAutomation(token, rule.id, {
            expected_revision: rule.revision,
            ...(form.name !== this.initial.name && { name: form.name }),
            ...(form.description !== this.initial.description && { description: form.description }),
            ...(form.message !== this.initial.message && { message: form.message }),
            ...(form.fresh_conversation !== this.initial.fresh_conversation && { fresh_conversation: form.fresh_conversation }),
            ...(runtimeConfig !== rule.runtime_config && { runtime_config: runtimeConfig }),
            ...(triggerChanged && trigger),
          })
        : await createAutomation(token, { name: form.name, description: form.description, message: form.message,
            runtime_config: runtimeConfig, ...trigger, ...(conversationTarget === "__new__" ? {} : { conversation_id: conversationTarget }),
            ...(form.fresh_conversation && { fresh_conversation: true }) })
      if (!ownsSession()) return false
      applyRule(this.session, saved, readRevision)
      this.saved = true
      return this.alive
    } catch (caught) {
      if (!ownsSession()) return false
      const failure = normalizeAppError(caught, { fallbackMessage: i18n.t("automation.feedback.saveFailed") })
      const denied = [401, 403, 404].includes(failure.status ?? 0)
      if (rule && denied) removeRule(this.session, rule.id, caught)
      else if (rule && failure.status === 409) refreshConflictedRule(this.session, rule)
      const rejected = ["validation", "unauthorized", "forbidden", "not_found"].includes(failure.kind) || failure.status === 409 || failure.status === 429
      this.write({ error: failure.message, conflict: !!rule && failure.status === 409, createUncertain: !rule && !rejected })
      return false
    } finally { this.write({ saving: false }) }
  }
}

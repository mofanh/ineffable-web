import * as React from "react"
import { PauseIcon, PencilIcon, PlayIcon, TargetIcon, Trash2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter } from "@/components/app/app-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { getGoal, updateGoal, type ConversationGoal, type GoalChange, type GoalRuntime } from "../api/conversation-goal"
import { DEFAULT_GOAL_ROUNDS, MAX_GOAL_ROUNDS, type GoalCommand } from "../model/goal-command"

export type ConversationGoalHandle = {
  command: (command: GoalCommand, onAccepted?: () => void) => Promise<void>
}

type GoalForm = { objective: string; limit: string; editing: boolean; expected: string | null }
type GoalCommandOptions = { onAccepted?: () => void; roundLimit?: number; shownGoal?: ConversationGoal }
type GoalProps = {
  accessToken: string | null
  sessionId: string | null
  conversationId: string | null
  observedRun: string | null
  pageActive: boolean
  captureSelection: () => () => boolean
  runtime: () => GoalRuntime
  reserveConversation: (objective: string) => Promise<{ id: string; select: () => void }>
  onRoundChange: (conversationId: string) => void
}

function goalVersion(goal: ConversationGoal | null) {
  return goal && `${goal.id}:${goal.revision}`
}

export const ConversationGoalControls = React.forwardRef<ConversationGoalHandle, GoalProps>(function ConversationGoalControls({
  accessToken, sessionId, conversationId, observedRun, pageActive, captureSelection, runtime, reserveConversation, onRoundChange,
}, handle) {
  const { t } = useTranslation()
  const [goal, setGoal] = React.useState<ConversationGoal | null>(null)
  const latest = React.useRef<ConversationGoal | null>(null)
  const [form, setForm] = React.useState<GoalForm | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const mutation = React.useRef(false)
  const activeRead = React.useRef<AbortController | null>(null)
  const objectiveId = React.useId()
  const roundsId = React.useId()

  function accept(snapshot: ConversationGoal | null, target: string) {
    if (snapshot && snapshot.conversation_id !== target) throw new Error(t("goal.updateFailed"))
    const previous = latest.current
    latest.current = snapshot
    setGoal(snapshot)
    if ((previous?.active_run_id ?? null) !== (snapshot?.active_run_id ?? null) ||
      (previous?.rounds_started ?? 0) !== (snapshot?.rounds_started ?? 0)) onRoundChange(target)
  }

  async function load() {
    if (!accessToken || !sessionId || !conversationId || activeRead.current || mutation.current) return
    const current = captureSelection()
    const controller = new AbortController()
    activeRead.current = controller
    try {
      const snapshot = await getGoal(accessToken, sessionId, conversationId, controller.signal)
      if (!controller.signal.aborted && current() && !mutation.current) accept(snapshot, conversationId)
    } catch {
      // Reopening the controls makes an explicit read and shows its error.
    } finally {
      if (activeRead.current === controller) activeRead.current = null
    }
  }

  const observe = React.useEffectEvent(load)
  const shouldObserve = goal?.state === "active" && goal.armed || Boolean(goal?.active_run_id)
  React.useEffect(() => {
    if (pageActive) void observe()
    if (!pageActive || !conversationId || !shouldObserve) return
    const timer = window.setInterval(() => { void observe() }, 1500)
    return () => window.clearInterval(timer)
  }, [accessToken, conversationId, observedRun, pageActive, shouldObserve])
  React.useEffect(() => () => activeRead.current?.abort(), [])

  function editForm(value: ConversationGoal | null) {
    const editable = value?.state === "completed" ? null : value
    return { objective: editable?.objective ?? "", limit: String(editable?.round_limit ?? DEFAULT_GOAL_ROUNDS),
      editing: Boolean(editable), expected: goalVersion(value) }
  }

  async function command(input: GoalCommand, { onAccepted, roundLimit, shownGoal }: GoalCommandOptions = {}) {
    if (!accessToken || !sessionId || mutation.current) return
    const ownsSelection = captureSelection()
    if (!ownsSelection()) return
    mutation.current = true
    activeRead.current?.abort()
    activeRead.current = null
    setBusy(true)
    setError(null)
    let target = conversationId
    try {
      const current = shownGoal ?? (target ? await getGoal(accessToken, sessionId, target) : null)
      if (!ownsSelection()) return
      if (target && !shownGoal) accept(current, target)
      if (input.action === "show") {
        setForm(editForm(current))
        onAccepted?.()
        return
      }
      if (form && (roundLimit != null || input.action === "clear") && form.expected !== goalVersion(current)) {
        throw new Error(t("goal.changed"))
      }
      if (input.action === "start" && current && current.state !== "completed") throw new Error(t("goal.alreadyExists"))
      if (input.action !== "start" && (!target || !current)) throw new Error(t("goal.noGoal"))
      if (input.action === "resume" && current?.state === "completed") throw new Error(t("goal.completed"))
      if (input.action === "resume" && current?.state === "active" && current.armed) {
        onAccepted?.()
        return
      }
      if (input.action === "pause" && current?.state !== "active") {
        onAccepted?.()
        return
      }
      let change: GoalChange
      switch (input.action) {
        case "start":
        case "edit": {
          const objective = input.objective.trim()
          const limit = roundLimit ?? (input.action === "edit" ? current?.round_limit : undefined) ?? DEFAULT_GOAL_ROUNDS
          if (!objective || Array.from(objective).length > 4000) throw new Error(t("goal.invalidObjective"))
          if (!Number.isInteger(limit) || limit < Math.max(1, input.action === "edit" ? current?.rounds_started ?? 0 : 0) ||
              limit > MAX_GOAL_ROUNDS) throw new Error(t("goal.invalidLimit"))
          change = input.action === "start" ? { action: "start", objective, round_limit: limit, runtime: runtime() }
            : { action: "edit", objective, round_limit: limit }
          break
        }
        case "resume":
          if (current && current.rounds_started >= current.round_limit) throw new Error(t("goal.limitReached"))
          change = { action: "resume", runtime: runtime() }
          break
        case "pause":
        case "clear":
          change = { action: input.action }
          break
      }
      const reservation = !target && change.action === "start" ? await reserveConversation(change.objective) : null
      if (!ownsSelection()) return
      target = target ?? reservation?.id ?? null
      if (!target) return
      const updated = await updateGoal(accessToken, sessionId, target, current, change)
      if (!ownsSelection()) return
      if (!reservation) accept(updated, target)
      onAccepted?.()
      setForm(null)
      reservation?.select()
      if (input.action === "clear") notify.success({ title: t("goal.cleared") })
    } catch (problem) {
      if (!ownsSelection()) return
      const message = normalizeAppError(problem, { fallbackMessage: t("goal.updateFailed") }).message
      const description = t(`goal.errors.${message}`, { defaultValue: message })
      if (form) setError(description)
      else notify.error({ title: t("goal.updateFailed"), description })
    } finally {
      mutation.current = false
      if (ownsSelection()) {
        setBusy(false)
        void load()
      }
    }
  }

  // Both entry points go through the same scoped status and command handling.
  React.useImperativeHandle(handle, () => ({ command: (input, onAccepted) => command(input, { onAccepted }) }))

  const running = goal?.state === "active" && goal.armed
  const state = goal?.state === "active" && !running ? "suspended" : goal?.state
  const status = goal && t(`goal.state.${state}`)
  const progress = goal && t("goal.progress", { count: goal.rounds_started, limit: goal.round_limit })
  const reason = goal?.reason || (goal?.reason_code && t(`goal.reason.${goal.reason_code}`, { defaultValue: "" }))
  const resumeDisabled = goal && goal.rounds_started >= goal.round_limit

  return <>
    {goal && goal.state !== "completed" && <div data-conversation-goal className="mb-2 min-w-0 rounded-lg border bg-muted/25 px-2.5 py-1.5">
      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        <button type="button" onClick={() => void command({ action: "show" }, { shownGoal: goal })} disabled={busy}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left text-sm focus-visible:outline-2 focus-visible:outline-ring">
          <TargetIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate" title={goal.objective}>{goal.objective}</span>
        </button>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums" role="status">
          {running ? progress : status}
        </span>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy || (!running && Boolean(resumeDisabled))}
          aria-label={t(running ? "goal.pause" : "goal.resume")} title={t(running ? "goal.pause" : "goal.resume")}
          onClick={() => void command({ action: running ? "pause" : "resume" }, { shownGoal: goal })}>
          {running ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
        </Button>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
          aria-label={t("goal.edit")} title={t("goal.edit")} onClick={() => void command({ action: "show" }, { shownGoal: goal })}>
          <PencilIcon aria-hidden="true" />
        </Button>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
          aria-label={t("goal.clear")} title={t("goal.clear")} onClick={() => void command({ action: "clear" }, { shownGoal: goal })}>
          <Trash2Icon aria-hidden="true" />
        </Button>
      </div>
      {reason && <p className="truncate ps-6 text-xs leading-5 text-muted-foreground" title={reason}>{reason}</p>}
    </div>}
    <AppDialog open={Boolean(form)} onOpenChange={open => { if (!open && !busy) setForm(null) }}
      title={t(form?.editing ? "goal.edit" : "goal.title")} description={t("goal.description")} maxWidth="lg">
      {form && <form className="space-y-3" onSubmit={event => {
        event.preventDefault()
        void command({ action: form.editing ? "edit" : "start", objective: form.objective }, { roundLimit: Number(form.limit) })
      }}>
        {goal && <div className="text-sm text-muted-foreground">
          <p>{status} · {progress}</p>
          {reason && <p className="mt-1 wrap-anywhere">{reason}</p>}
          {goal.state === "completed" && <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{goal.objective}</p>}
        </div>}
        <div className="space-y-1.5">
          <label htmlFor={objectiveId} className="text-sm font-medium">{t("goal.objective")}</label>
          <Textarea id={objectiveId} value={form.objective} rows={4} maxLength={4000}
            autoFocus disabled={busy} onChange={event => setForm({ ...form, objective: event.target.value })} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={roundsId} className="text-sm font-medium">{t("goal.limit")}</label>
          <Input id={roundsId} type="number" className="w-24" min={Math.max(1, form.editing ? goal?.rounds_started ?? 0 : 0)}
            max={MAX_GOAL_ROUNDS} value={form.limit} disabled={busy} onChange={event => setForm({ ...form, limit: event.target.value })} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AppDialogFooter className="-mx-4 -mb-4 sm:-mx-5 sm:-mb-5">
          {goal && <Button type="button" variant="ghost" className="mr-auto" disabled={busy}
            onClick={() => void command({ action: "clear" })}>
            <Trash2Icon aria-hidden="true" />{t("goal.clear")}
          </Button>}
          <Button type="button" variant="outline" disabled={busy} onClick={() => setForm(null)}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={busy || !form.objective.trim()}>{t(form.editing ? "common.save" : "goal.start")}</Button>
        </AppDialogFooter>
      </form>}
    </AppDialog>
  </>
})

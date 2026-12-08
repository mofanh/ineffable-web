import * as React from "react"
import { CheckIcon, PauseIcon, PencilIcon, PlayIcon, TargetIcon, Trash2Icon, XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { getGoal, updateGoal, type ConversationGoal, type GoalChange, type GoalReference, type GoalRuntime } from "../api/conversation-goal"
import { MAX_GOAL_ROUNDS, type GoalCommand } from "../model/goal-command"

export type ConversationGoalHandle = {
  command: (command: GoalCommand, submission: GoalSubmission) => Promise<void>
}

type GoalEdit = { objective: string; limit: string; snapshot: ConversationGoal }
type GoalConversationReservation = { id: string; select: () => void }
type GoalSubmission = { draft: object; revision: number; onAccepted: () => void }
type GoalStartAttempt = { conversationId: string; revision: number; objective: string; expected: GoalReference | null }
type GoalCommandOptions = {
  submission?: GoalSubmission
  roundLimit?: number
  shownGoal?: ConversationGoal
  fromEditor?: boolean
}
type GoalProps = {
  accessToken: string | null
  sessionId: string | null
  conversationId: string | null
  observedRun: string | null
  pageActive: boolean
  captureSelection: () => () => boolean
  runtime: () => GoalRuntime
  reserveConversation: (objective: string) => Promise<GoalConversationReservation>
  onRoundChange: (conversationId: string) => void
}

// Keep the original write condition with the draft across conversation switches.
const goalStarts = new WeakMap<object, GoalStartAttempt>()

function confirmsGoalStart(snapshot: ConversationGoal | null | undefined, attempt: GoalStartAttempt): snapshot is ConversationGoal {
  return snapshot?.conversation_id === attempt.conversationId && snapshot.id !== attempt.expected?.id &&
    snapshot.objective === attempt.objective
}

function displayGoalState(goal: ConversationGoal) {
  return goal.state === "active" && !goal.armed ? "suspended" : goal.state
}

export const ConversationGoalControls = React.forwardRef<ConversationGoalHandle, GoalProps>(function ConversationGoalControls({
  accessToken, sessionId, conversationId, observedRun, pageActive, captureSelection, runtime, reserveConversation, onRoundChange,
}, handle) {
  const { t } = useTranslation()
  const [goal, setGoal] = React.useState<ConversationGoal | null>(null)
  const latest = React.useRef<ConversationGoal | null>(null)
  const [editor, setEditor] = React.useState<GoalEdit | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const mutation = React.useRef(false)
  const activeRead = React.useRef<AbortController | null>(null)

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
      // An explicit /goal status request reports read errors.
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
  React.useEffect(() => () => {
    activeRead.current?.abort()
    activeRead.current = null
  }, [])

  async function command(input: GoalCommand, { submission, roundLimit, shownGoal, fromEditor }: GoalCommandOptions = {}) {
    if (!accessToken || !sessionId || mutation.current) return
    const ownsSelection = captureSelection()
    if (!ownsSelection()) return
    mutation.current = true
    activeRead.current?.abort()
    activeRead.current = null
    setBusy(true)
    setError(null)
    const onAccepted = submission?.onAccepted
    const previousStart = input.action === "start" && submission ? goalStarts.get(submission.draft) : undefined
    const retry = previousStart?.revision === submission?.revision ? previousStart : undefined
    let target = conversationId
    let reservation: GoalConversationReservation | null = null
    let startAttempt: GoalStartAttempt | undefined
    try {
      const current = shownGoal ?? (target ? await getGoal(accessToken, sessionId, target) : null)
      if (!ownsSelection()) return
      if (target && !shownGoal) accept(current, target)
      if (input.action === "show") {
        if (current) {
          const objective = Array.from(current.objective)
          notify.info({
            title: `${t(`goal.state.${displayGoalState(current)}`)} · ${t("goal.progress", { count: current.rounds_started, limit: current.round_limit })}`,
            description: objective.length > 160 ? objective.slice(0, 160).join("") + "…" : current.objective,
          })
        } else {
          notify.info({ title: t("goal.noGoal"), description: t("goal.startHint") })
        }
        onAccepted?.()
        return
      }
      if (submission && retry && confirmsGoalStart(current, retry)) {
        goalStarts.delete(submission.draft)
        onAccepted?.()
        return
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
          if (!objective || Array.from(objective).length > 4000) throw new Error(t("goal.invalidObjective"))
          if (input.action === "start") {
            change = { action: "start", objective, runtime: runtime() }
          } else {
            if (!current) throw new Error(t("goal.noGoal"))
            const limit = roundLimit ?? current.round_limit
            if (!Number.isInteger(limit) || limit < Math.max(1, current.rounds_started) ||
                limit > MAX_GOAL_ROUNDS) throw new Error(t("goal.invalidLimit", { max: MAX_GOAL_ROUNDS }))
            change = { action: "edit", objective, round_limit: limit }
          }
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
      if (!target && change.action === "start") reservation = await reserveConversation(change.objective)
      if (!ownsSelection()) return
      target = target ?? reservation?.id ?? null
      if (!target) return
      if (change.action === "start" && submission) {
        startAttempt = retry?.conversationId === target ? retry : {
          conversationId: target, revision: submission.revision, objective: change.objective,
          expected: current && { id: current.id, revision: current.revision },
        }
        goalStarts.set(submission.draft, startAttempt)
      }
      const expected = startAttempt ? startAttempt.expected : current
      const updated = await updateGoal(accessToken, sessionId, target, expected, change)
      if (!ownsSelection()) return
      if (!reservation) accept(updated, target)
      if (submission && startAttempt) goalStarts.delete(submission.draft)
      onAccepted?.()
      setEditor(null)
      reservation?.select()
      if (input.action === "clear") notify.success({ title: t("goal.cleared") })
    } catch (problem) {
      if (!ownsSelection()) return
      if (submission && startAttempt) {
        const saved = await getGoal(accessToken, sessionId, startAttempt.conversationId).catch(() => undefined)
        if (!ownsSelection()) return
        if (confirmsGoalStart(saved, startAttempt)) {
          if (!reservation) accept(saved, startAttempt.conversationId)
          goalStarts.delete(submission.draft)
          onAccepted?.()
          reservation?.select()
          return
        }
      }
      const title = t("goal.updateFailed")
      const message = normalizeAppError(problem, { fallbackMessage: title }).message
      const description = t(`goal.errors.${message}`, { defaultValue: message })
      if (fromEditor) setError(description)
      else notify.error({ title, description: description === title ? undefined : description })
    } finally {
      mutation.current = false
      if (ownsSelection()) {
        setBusy(false)
        void load()
      }
    }
  }

  React.useImperativeHandle(handle, () => ({ command: (input, submission) => command(input, { submission }) }))

  if (!goal || goal.state === "completed") return null
  const running = goal.state === "active" && goal.armed
  const status = t(`goal.state.${displayGoalState(goal)}`)
  const progress = t("goal.progress", { count: goal.rounds_started, limit: goal.round_limit })
  const reason = goal.reason || (goal.reason_code && t(`goal.reason.${goal.reason_code}`, { defaultValue: "" }))
  const limitReached = goal.rounds_started >= goal.round_limit

  function editGoal(snapshot: ConversationGoal) {
    setError(null)
    setEditor({ objective: snapshot.objective, limit: String(snapshot.round_limit), snapshot })
  }

  if (editor && editor.snapshot.id === goal.id) {
    return <form data-conversation-goal className="mb-2 min-w-0 rounded-lg border bg-muted/25 p-2"
      onSubmit={event => {
        event.preventDefault()
        void command({ action: "edit", objective: editor.objective }, {
          shownGoal: editor.snapshot, roundLimit: Number(editor.limit), fromEditor: true,
        })
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) {
          event.preventDefault()
          setEditor(null)
        }
      }}>
      <div className="flex min-w-0 items-start gap-1.5">
        <Textarea aria-label={t("goal.objective")} autoFocus disabled={busy}
          value={editor.objective} rows={2} maxLength={4000} className="min-w-0 flex-1 resize-y bg-background"
          onChange={event => setEditor({ ...editor, objective: event.target.value })}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (!busy && editor.objective.trim() && !event.repeat) event.currentTarget.form?.requestSubmit()
          }} />
        <Button type="submit" size="icon-xs" variant="ghost" disabled={busy || !editor.objective.trim()}
          aria-label={t("common.save")} title={t("common.save")}>
          <CheckIcon aria-hidden="true" />
        </Button>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
          aria-label={t("common.cancel")} title={t("common.cancel")} onClick={() => setEditor(null)}>
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {limitReached && goal.round_limit < MAX_GOAL_ROUNDS &&
        <label className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
          {t("goal.limit")}
          <Input type="number" className="w-20" min={Math.max(1, goal.rounds_started)}
            max={MAX_GOAL_ROUNDS} required value={editor.limit} disabled={busy}
            onChange={event => setEditor({ ...editor, limit: event.target.value })} />
        </label>}
      {error && <p role="alert" className="pt-1 text-xs text-destructive">{error}</p>}
    </form>
  }
  return (
    <div data-conversation-goal className="mb-2 min-w-0 rounded-lg border bg-muted/25 px-2.5 py-1.5">
      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <TargetIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate" title={goal.objective}>{goal.objective}</span>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums" role="status">
          {running ? progress : status}
        </span>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy || (!running && limitReached)}
          aria-label={t(running ? "goal.pause" : "goal.resume")} title={t(running ? "goal.pause" : "goal.resume")}
          onClick={() => void command({ action: running ? "pause" : "resume" }, { shownGoal: goal })}>
          {running ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
        </Button>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
          aria-label={t("goal.edit")} title={t("goal.edit")} onClick={() => editGoal(goal)}>
          <PencilIcon aria-hidden="true" />
        </Button>
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
          aria-label={t("goal.clear")} title={t("goal.clear")} onClick={() => void command({ action: "clear" }, { shownGoal: goal })}>
          <Trash2Icon aria-hidden="true" />
        </Button>
      </div>
      {reason && <p className="truncate ps-6 text-xs leading-5 text-muted-foreground" title={reason}>{reason}</p>}
    </div>
  )
})

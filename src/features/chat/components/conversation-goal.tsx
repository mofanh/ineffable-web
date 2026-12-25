import * as React from "react"
import { CheckIcon, ChevronDownIcon, PauseIcon, PencilIcon, PlayIcon, TargetIcon, Trash2Icon, XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { normalizeAppError } from "@/lib/app/api-errors"
import type { ImageReference } from "@/lib/api/images"
import { notify } from "@/lib/app/notifications"
import { getCurrentLocale } from "@/lib/i18n/i18n"
import { getGoal, getGoalCommandReceipt, updateGoal, type ConversationGoal, type GoalChange, type GoalPlan, type GoalReference, type GoalRuntime } from "../api/conversation-goal"
import { MAX_GOAL_ROUNDS, type GoalCommand } from "../model/goal-command"
import { useChatScrollBoundary } from "./chat-scroll-boundary"

export type ConversationGoalHandle = {
  command: (command: GoalCommand, submission: GoalSubmission) => Promise<void>
}

type GoalEdit = { objective: string; limit: string; agentLimit: string; snapshot: ConversationGoal }
type GoalConversationReservation = { id: string; select: () => void }
type GoalSubmission = { draft: object; revision: number; images?: ImageReference[]; onAccepted: () => void }
type GoalAttempt = {
  sessionId: string
  conversationId: string
  revision: number
  expected: GoalReference | null
  commandId: string
  change: GoalChange
  images?: ImageReference[]
}
type GoalCommandOptions = {
  submission?: GoalSubmission
  roundLimit?: number
  agentRoundLimit?: number
  shownGoal?: ConversationGoal
  fromEditor?: boolean
}
type GoalProps = {
  accessToken: string | null
  sessionId: string | null
  conversationId: string | null
  observedRun: string | null
  goalChangeVersion: number
  pageActive: boolean
  captureSelection: () => () => boolean
  runtime: () => GoalRuntime
  reserveConversation: (objective: string) => Promise<GoalConversationReservation>
  onRoundChange: (conversationId: string) => void
}

// Keep the original write condition with the draft across conversation switches.
const goalAttempts = new WeakMap<object, GoalAttempt>()

function displayGoalState(goal: ConversationGoal) {
  return goal.state === "active" && !goal.armed ? "suspended" : goal.state
}

function isOlderGoal(previous: ConversationGoal, next: ConversationGoal) {
  // Replacing a goal advances the conversation's revision even though the ID changes.
  if (previous.revision !== next.revision) return next.revision < previous.revision
  if (previous.id !== next.id) return true
  // Agent plan writes advance their own version without invalidating the Goal editor.
  if (previous.plan?.version !== next.plan?.version) return (next.plan?.version ?? -1) < (previous.plan?.version ?? -1)
  if (!previous.updated_at || !next.updated_at) return false
  return Date.parse(next.updated_at) < Date.parse(previous.updated_at)
}

function GoalMilestones({ steps }: { steps: GoalPlan["steps"] }) {
  const { t } = useTranslation()
  const scrollRef = useChatScrollBoundary<HTMLOListElement>()
  return (
    <ol data-chat-scroll-region ref={scrollRef}
      className="my-1 grid max-h-[min(24dvh,180px)] grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-2 overflow-y-auto overscroll-contain pe-2 text-xs leading-5">
      {steps.map((step, index) => (
        <li key={`${index}:${step.title}`} className="col-span-full grid grid-cols-subgrid">
          <span className={step.status === "in_progress" ? "font-medium text-primary" : "text-muted-foreground"}>
            {t(`planning.todo.status.${step.status}`)}
          </span>
          <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {step.title}
            {step.evidence && <p className="text-muted-foreground">
              <span className="me-1 font-medium">{t("goal.evidence")}</span>{step.evidence}
            </p>}
          </div>
        </li>
      ))}
    </ol>
  )
}

function sameGoalImages(previous: ImageReference[] = [], current: ImageReference[] = []) {
  return previous.length === current.length && previous.every((image, index) =>
    image.workspace_id === current[index].workspace_id &&
    image.object_id === current[index].object_id &&
    image.version_id === current[index].version_id)
}

export const ConversationGoalControls = React.forwardRef<ConversationGoalHandle, GoalProps>(function ConversationGoalControls({
  accessToken, sessionId, conversationId, observedRun, goalChangeVersion, pageActive, captureSelection, runtime, reserveConversation, onRoundChange,
}, handle) {
  const { t } = useTranslation()
  const [goal, setGoal] = React.useState<ConversationGoal | null>(null)
  const latest = React.useRef<ConversationGoal | null>(null)
  const [editor, setEditor] = React.useState<GoalEdit | null>(null)
  const [expandedGoalId, setExpandedGoalId] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const mutation = React.useRef(false)
  const activeRead = React.useRef<AbortController | null>(null)

  function accept(snapshot: ConversationGoal | null, target: string) {
    if (snapshot && snapshot.conversation_id !== target) throw new Error(t("goal.updateFailed"))
    const previous = latest.current
    if (previous && snapshot && isOlderGoal(previous, snapshot)) return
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
  const refresh = React.useEffectEvent(() => {
    activeRead.current?.abort()
    activeRead.current = null
    void load()
  })
  React.useEffect(() => {
    if (pageActive) refresh()
  }, [accessToken, conversationId, observedRun, goalChangeVersion, pageActive])
  const shouldObserve = goal?.state === "active" && goal.armed || Boolean(goal?.active_run_id)
  React.useEffect(() => {
    if (!pageActive || !conversationId || !shouldObserve) return
    const timer = window.setInterval(() => { void observe() }, 1500)
    return () => window.clearInterval(timer)
  }, [accessToken, conversationId, observedRun, goalChangeVersion, pageActive, shouldObserve])
  React.useEffect(() => () => {
    activeRead.current?.abort()
    activeRead.current = null
  }, [])

  async function command(input: GoalCommand, { submission, roundLimit, agentRoundLimit, shownGoal, fromEditor }: GoalCommandOptions = {}) {
    if (!accessToken || !sessionId || mutation.current) return
    const ownsSelection = captureSelection()
    if (!ownsSelection()) return
    mutation.current = true
    activeRead.current?.abort()
    activeRead.current = null
    setBusy(true)
    setError(null)
    const onAccepted = submission?.onAccepted
    const previous = submission ? goalAttempts.get(submission.draft) : undefined
    const retry = previous?.sessionId === sessionId && previous.revision === submission?.revision &&
      sameGoalImages(previous.images, submission?.images) &&
      (previous.conversationId === conversationId || (!conversationId && previous.change.action === "start")) ? previous : undefined
    let target = conversationId
    let reservation: GoalConversationReservation | null = null
    let attempt = retry
    const confirm = (snapshot: ConversationGoal | null) => {
      if (!reservation && target) { accept(snapshot, target); onRoundChange(target) }
      if (submission) goalAttempts.delete(submission.draft)
      onAccepted?.()
      setEditor(null)
      reservation?.select()
      if (input.action === "clear") notify.success({ title: t("goal.cleared") })
      if (input.action !== "show") return
      if (snapshot) {
        const objective = Array.from(snapshot.objective)
        notify.info({
          title: `${t(`goal.state.${displayGoalState(snapshot)}`)} · ${t("goal.progress", { count: snapshot.rounds_started, limit: snapshot.round_limit })}`,
          description: objective.length > 160 ? objective.slice(0, 160).join("") + "…" : snapshot.objective,
        })
      } else {
        notify.info({ title: t("goal.noGoal"), description: t("goal.startHint") })
      }
    }
    try {
      const commandId = submission && (conversationId || input.action !== "show") ? crypto.randomUUID() : undefined
      const current = shownGoal ?? (target ? await getGoal(accessToken, sessionId, target) : null)
      if (!ownsSelection()) return
      if (target && !shownGoal) accept(current, target)
      if (input.action === "show" && !target) {
        confirm(null)
        return
      }
      if (submission && retry) {
        if (!target && retry.change.action === "start") {
          reservation = await reserveConversation(retry.change.objective)
          if (!ownsSelection()) return
          target = reservation.id
        }
        if (target !== retry.conversationId) throw new Error(t("goal.updateFailed"))
        const receipt = await getGoalCommandReceipt(accessToken, sessionId, retry.conversationId, retry.commandId)
          .catch(() => undefined)
        if (!ownsSelection()) return
        if (!receipt) {
          const updated = await updateGoal(accessToken, sessionId, target, retry.expected, retry.change, {
            commandId: retry.commandId, images: retry.images,
          })
          if (!ownsSelection()) return
          confirm(updated)
        } else {
          confirm(receipt.goal)
        }
        return
      }
      if (input.action === "start" && current && current.state !== "completed") throw new Error(t("goal.alreadyExists"))
      if (input.action !== "start" && input.action !== "clear" && input.action !== "show" && (!target || !current)) throw new Error(t("goal.noGoal"))
      if (input.action === "clear" && !target) { confirm(null); return }
      if (input.action === "resume" && current?.state === "completed") throw new Error(t("goal.completed"))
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
            if (agentRoundLimit !== undefined && (!Number.isInteger(agentRoundLimit) ||
                agentRoundLimit < limit || agentRoundLimit > MAX_GOAL_ROUNDS)) {
              throw new Error(t("goal.invalidAgentLimit", { max: MAX_GOAL_ROUNDS }))
            }
            change = { action: "edit", objective, round_limit: limit,
              ...(agentRoundLimit !== undefined ? { agent_round_limit: agentRoundLimit } : {}),
              ...(submission?.images?.length || objective.includes("workspace://") || current.state === "completed" ? { runtime: runtime() } : {}) }
          }
          break
        }
        case "resume":
          if (current && current.rounds_started >= current.round_limit) throw new Error(t("goal.limitReached"))
          change = { action: "resume", runtime: runtime() }
          break
        case "pause":
        case "clear":
        case "show":
          change = { action: input.action }
          break
      }
      if (!target && change.action === "start") reservation = await reserveConversation(change.objective)
      if (!ownsSelection()) return
      target = target ?? reservation?.id ?? null
      if (!target) return
      const expected = change.action !== "show" && current ? { id: current.id, revision: current.revision } : null
      const images = submission?.images?.length ? submission.images : undefined
      if (submission && commandId) {
        attempt = { sessionId, conversationId: target, revision: submission.revision, commandId, expected, change, images }
        goalAttempts.set(submission.draft, attempt)
      }
      const updated = await updateGoal(accessToken, sessionId, target, expected, change,
        commandId ? { commandId, images } : undefined)
      if (!ownsSelection()) return
      confirm(updated)
    } catch (problem) {
      if (!ownsSelection()) return
      if (submission && target && attempt?.conversationId === target) {
        const receipt = await getGoalCommandReceipt(accessToken, sessionId, target, attempt.commandId)
          .catch(() => undefined)
        if (!ownsSelection()) return
        if (receipt) {
          confirm(receipt.goal)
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

  if (!goal) return null
  const completed = goal.state === "completed"
  const steps = goal.plan?.steps
  if (completed && !steps?.length) return null
  const running = goal.state === "active" && goal.armed
  const status = t(`goal.state.${displayGoalState(goal)}`)
  const progress = t("goal.progress", { count: goal.rounds_started, limit: goal.round_limit })
  const reason = goal.reason || (goal.reason_code && t(`goal.reason.${goal.reason_code}`, { defaultValue: "" }))
  const detail = reason || (running ? goal.continuation?.next_action : null)
  const limitReached = goal.rounds_started >= goal.round_limit

  function editGoal(snapshot: ConversationGoal) {
    setError(null)
    const agentLimit = snapshot.agent_round_limit
    setEditor({ objective: snapshot.objective, limit: String(snapshot.round_limit),
      agentLimit: agentLimit && agentLimit > snapshot.round_limit ? String(agentLimit) : "", snapshot })
  }

  if (!completed && editor && editor.snapshot.id === goal.id) {
    return <form data-conversation-goal className="conversation-goal-dock p-2"
      onSubmit={event => {
        event.preventDefault()
        const limit = Number(editor.limit)
        const agentRoundLimit = editor.agentLimit ? Number(editor.agentLimit)
          : editor.snapshot.agent_round_limit != null ? limit : undefined
        void command({ action: "edit", objective: editor.objective }, {
          shownGoal: editor.snapshot, roundLimit: limit, agentRoundLimit, fromEditor: true,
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
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <label className="flex items-center gap-2">
            {t("goal.limit")}
            <Input type="number" className="w-20" min={Math.max(1, goal.rounds_started)}
              max={MAX_GOAL_ROUNDS} required value={editor.limit} disabled={busy}
              onChange={event => setEditor({ ...editor, limit: event.target.value })} />
        </label>
        <label className="flex items-center gap-2" title={t("goal.agentLimitHint")}>
          {t("goal.agentLimit")}
          <Input type="number" className="w-20" min={Number(editor.limit) || 1}
            max={MAX_GOAL_ROUNDS} placeholder={editor.limit} value={editor.agentLimit} disabled={busy}
            onChange={event => setEditor({ ...editor, agentLimit: event.target.value })} />
        </label>
      </div>
      {error && <p role="alert" className="pt-1 text-xs text-destructive">{error}</p>}
    </form>
  }
  const expanded = expandedGoalId === goal.id
  const planToggle = steps?.length ? (
    <Button type="button" size="xs" variant="ghost" aria-expanded={expanded}
      className="px-1 font-normal text-muted-foreground tabular-nums"
      onClick={() => setExpandedGoalId(expanded ? null : goal.id)}>
      {t("goal.planProgress", {
        completed: steps.filter(step => step.status === "completed").length.toLocaleString(getCurrentLocale()),
        total: steps.length.toLocaleString(getCurrentLocale()),
      })}
      <ChevronDownIcon aria-hidden className={expanded ? "rotate-180" : undefined} />
    </Button>
  ) : null
  return (
    <section data-conversation-goal aria-label={t("goal.title")} className="conversation-goal-dock @container py-1 ps-3 pe-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 sm:gap-x-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px] leading-5 @max-[18rem]:basis-full">
          <TargetIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">{t("goal.title")}</span>
          <span className="truncate" title={goal.objective}>{goal.objective}</span>
        </div>
        <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums" role="status">
          {running ? progress : status}
        </span>
        {completed ? planToggle : <>
          <Button type="button" size="icon-xs" variant="ghost" disabled={busy || (!running && limitReached)}
            aria-label={t(running ? "goal.pause" : "goal.resume")} title={t(running ? "goal.pause" : "goal.resume")}
            onClick={() => void command({ action: running ? "pause" : "resume" }, { shownGoal: goal })}>
            {running ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
          </Button>
          <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
            aria-label={t("goal.edit")} title={t("goal.edit")} onClick={() => editGoal(goal)}>
            <PencilIcon aria-hidden="true" />
          </Button>
        </>}
        <Button type="button" size="icon-xs" variant="ghost" disabled={busy}
          aria-label={t("goal.clear")} title={t("goal.clear")} onClick={() => void command({ action: "clear" }, { shownGoal: goal })}>
          <Trash2Icon aria-hidden="true" />
        </Button>
      </div>
      {!completed && (planToggle || detail) && <div className="flex items-center gap-2 ps-6">
        {detail && <p className="truncate text-xs leading-5 text-muted-foreground"
          title={reason || [goal.continuation?.focus, detail].filter(Boolean).join("\n")}>{detail}</p>}
        {planToggle}
      </div>}
      {expanded && steps?.length ? <GoalMilestones steps={steps} /> : null}
    </section>
  )
})

import { ToolTrajectoryLink } from "./tool-trajectory-link"
import { PlanReviewCard } from "./plan-review-card"
import { assistantAnswerText, assistantCanonicalReply, canAutoCollapseAssistantProcess, hasAssistantReply } from "../model/assistant-process"
import { ChatProcessDisclosureProvider } from "./chat-process"
import { splitChatInput } from "../model/chat-input-references"
import { ConversationReferenceText } from "./conversation-references"
import { OpenResource } from "@/app/dsh/resource-actions"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import { WorkspaceFileTags } from "./workspace-file-tags"
import { QuotedText } from "./quote-preview"
import { SkillReferenceText } from "./skill-reference-text"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { ImageGallery } from "@/components/app/image-gallery"
import type { ImageReference } from "@/lib/api/images"
import { inputProgressLabel, isWaitingGuidedInput } from "@/features/chat/model/input-progress"
import * as React from "react"
import { ChatRowWindow, type ChatRowWindowHandle } from "./chat-row-window"
import { useTranslation } from "react-i18next"
import { IconBranchOutlineRegular } from "@/app/dsh/document-primitives.js"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { chatEntryIdentity as entryKey, type AssistantEntry, type ChatEntry } from "@/features/chat/gateway-chat-types"
import {
  ListCollapseIcon,
  TargetIcon,
  CircleHelpIcon,
  PauseIcon,
  MessageCircleQuestionIcon,
  BotIcon,
  BoxIcon,
  CheckIcon,
  Clock3Icon,
  CopyIcon,
  Loader2Icon,
  ShieldAlertIcon,
  SparklesIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  TimerIcon,
  XIcon,
} from "lucide-react"
import { WebNodeList } from "@/features/chat/components/agent-pane"
import { AgentReportStep } from "./agent-report-step"
import { isAgentReportInput, needsReportSource } from "../model/agent-report-turns"
import type { AgentUserInputResponse } from "@/features/chat/components/agent-tool-renderers"
import { cn } from "@/lib/utils"
import type { ConversationRunSummary, ConversationTokenReading } from "@/lib/api/api-client"
import { AnswerDetails } from "./conversation-statistics"
import { CopyAnswerButton, MessageTime, formatCompletionTime, useMessageDay } from "./chat-message-chrome"
import { formatConversationDuration } from "../model/conversation-duration"
import { modelRetryGroups, type ModelAttemptGroup, type ModelAttemptsByStep, type ModelAttemptsByAnchor } from "../model/conversation-model-measurements"
import { failedTurnRows, type FailedTurn } from "../model/failed-turns"
import { FailedTurnNotice } from "./failed-turn-notice"
import { ModelAttempts } from "./model-attempts"
import { ContextRecordPageRow, ContextRecordRow } from "./context-record-row"
import { projectChatContext, type ContextRecord } from "../model/context-records"

function showAttemptGroup(group: ModelAttemptGroup) {
  return group.length > 1 || group[0]?.run_status !== "failed"
}

const EMPTY_DISPLAY_NAMES: Record<string, string> = {}
const EMPTY_INTERACTING_ROWS: ReadonlyMap<string, string> = new Map()

const inputStatusIcons = {
  "inputProgress.sending": Loader2Icon,
  "inputProgress.received": Clock3Icon,
  "inputProgress.queued": Clock3Icon,
  "inputProgress.blocked": PauseIcon,
  "inputProgress.resuming": Loader2Icon,
  "inputProgress.processing": Loader2Icon,
  "inputProgress.finished": CheckIcon,
  "inputProgress.acceptedCancelled": XIcon,
  "inputProgress.acceptedAwaiting": MessageCircleQuestionIcon,
  "inputProgress.acceptedSuspended": PauseIcon,
  "inputProgress.cancelled": XIcon,
  "inputProgress.unconfirmed": CircleHelpIcon,
}

function InputStatusIcon({ label, phase }: { label: string; phase?: string }) {
  const { t } = useTranslation()
  const Icon = inputStatusIcons[label as keyof typeof inputStatusIcons] ?? CircleHelpIcon
  const spinning = Icon === Loader2Icon
  return (
    <div className="mt-0.5 flex justify-end" data-input-progress={phase}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={t(label)}
            className={cn(
              "inline-flex size-6 items-center justify-center rounded-md text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              ["inputProgress.blocked", "inputProgress.acceptedAwaiting", "inputProgress.acceptedSuspended"].includes(label) && "text-amber-600 dark:text-amber-400"
            )}
          >
            <Icon aria-hidden="true" className={cn("size-3.5", spinning && "motion-safe:animate-spin")} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>{t(label)}</TooltipContent>
      </Tooltip>
    </div>
  )
}

type ChatMessageListProps = {
  currentRun?: ConversationRunSummary | null
  onRetryTurn?: (input: import("../gateway-chat-types").UserEntry) => void
  planningConversationId?: string | null
  rowWindowRef?: React.Ref<ChatRowWindowHandle>
  onOpenConversation?: (conversationId: string) => void
  compactingRunId?: string | null
  accessToken?: string | null
  onImageReference?: (image: ImageReference) => void
  onInspectRun?: (runId: string, rowKey: string, call: string) => void
  onForkReply?: (messageSeq: number) => void
  onReplyFeedback?: (messageSeq: number, helpful: boolean) => void
  forkingReplySeq?: number | null
  entries: ChatEntry[]
  interactingRows?: ReadonlyMap<string, string>
  runUsage?: Readonly<Record<string, ConversationTokenReading>>
  modelAttempts?: ModelAttemptsByStep
  unrepresentedAttempts?: ModelAttemptsByAnchor
  modelDisplayNames?: Record<string, string>
  sandboxDisplayNames?: Record<string, string>
  hasOlderEntries: boolean
  isLoadingOlderEntries: boolean
  olderEntriesError: string | null
  runningRun?: Pick<ConversationRunSummary, "id" | "started_at"> | null
  runClockPaused?: boolean
  isLoadingInitial: boolean
  onLoadOlderConversationMessagesPage: () => void
  onLoadOlderContextRecords?: (entry: import("../gateway-chat-types").SystemEntry) => Promise<void>
  onStreamingContentProgress: () => void
  onApproveApproval: (entryId: string) => void
  onRejectApproval: (entryId: string, feedback?: string) => void
  activePlanReviewId?: string
  activeHumanRunId: string | null
  activeHumanNeedId?: string | null
  activeHumanNeedKind?: string | null
  onSubmitUserInput?: (response: AgentUserInputResponse) => Promise<void>
  trialVerdict?: {
    entryId: string
    busyAction: "accept" | "rollback" | null
    canAccept: boolean
    canRollback: boolean
    onAccept: () => void
    onRollback: () => void
  } | null
}

const RunActivity = React.memo(function RunActivity({ runId, startedAt, compacting, paused }: {
  runId: string
  startedAt?: string | null
  compacting: boolean
  paused: boolean
}) {
  const { t } = useTranslation()
  const start = startedAt ? Date.parse(startedAt) : NaN
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    if (paused || !Number.isFinite(start)) return
    const tick = () => setNow(Date.now())
    const firstTick = window.setTimeout(tick, 0)
    const timer = window.setInterval(tick, 1000)
    return () => {
      window.clearTimeout(firstTick)
      window.clearInterval(timer)
    }
  }, [paused, start])

  const seconds = Math.floor((now - start) / 1000)
  const duration = seconds > 0 ? formatConversationDuration(seconds * 1000) : null
  const label = t(compacting ? "chat.messages.compacting" : "chat.messages.processing")

  return (
    <div data-chat-run-activity data-run-id={runId} className="flex items-center gap-2 pb-1 text-sm text-muted-foreground tabular-nums">
      {compacting
        ? <ListCollapseIcon aria-hidden="true" className={cn("size-3.5 shrink-0", !paused && "motion-safe:animate-pulse")} />
        : <Loader2Icon aria-hidden="true" className={cn("size-3.5 shrink-0", !paused && "motion-safe:animate-spin")} />}
      <span className={duration ? "sr-only" : undefined} role="status">{label}</span>
      {duration && <span aria-hidden="true">
        {t(compacting ? "chat.messages.compactingFor" : "chat.messages.processingFor", { duration })}
      </span>}
    </div>
  )
})

function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = React.useState(() =>
    typeof window === "undefined"
      ? false
      : window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )

  React.useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    const handleChange = () => setPrefersReducedMotion(mediaQuery.matches)

    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    return () => mediaQuery.removeEventListener("change", handleChange)
  }, [])

  return prefersReducedMotion
}

export const ChatMessageList = React.memo(function ChatMessageList({
  planningConversationId,
  currentRun, onRetryTurn,
  rowWindowRef,
  onOpenConversation,
  compactingRunId,
  accessToken, onImageReference,
  entries,
  interactingRows = EMPTY_INTERACTING_ROWS,
  runUsage,
  modelAttempts,
  unrepresentedAttempts,
  modelDisplayNames = EMPTY_DISPLAY_NAMES,
  sandboxDisplayNames = EMPTY_DISPLAY_NAMES,
  hasOlderEntries,
  isLoadingOlderEntries,
  olderEntriesError,
  runningRun,
  runClockPaused = false,
  isLoadingInitial,
  onLoadOlderConversationMessagesPage,
  onLoadOlderContextRecords,
  onStreamingContentProgress,
  onApproveApproval,
  onRejectApproval,
  activePlanReviewId,
  activeHumanRunId,
  activeHumanNeedId,
  activeHumanNeedKind,
  onSubmitUserInput,
  trialVerdict,
  onInspectRun,
  onForkReply,
  onReplyFeedback,
  forkingReplySeq,
}: ChatMessageListProps) {
  const { t } = useTranslation()
  const prefersReducedMotion = usePrefersReducedMotion()
  const today = useMessageDay()
  const messageContentRef = React.useRef<HTMLDivElement | null>(null)
  const messageWindow = React.useRef<ChatRowWindowHandle>(null)
  const { rows, recordsByRow, owners } = React.useMemo(() => {
    const reviews = new Set(entries.flatMap(entry => entry.role === "approval" && entry.planReview ? [entry.planReview.id] : []))
    const projected = reviews.size || activePlanReviewId ? entries.filter(entry => {
      if ((entry.role !== "system" && entry.role !== "approval") || !entry.planReview) return true
      if (entry.planReview.id === activePlanReviewId) return false
      return entry.role !== "system" || !reviews.has(entry.planReview.id)
    }) : entries
    return projectChatContext(projected, interactingRows)
  }, [activePlanReviewId, entries, interactingRows])
  React.useImperativeHandle(rowWindowRef, () => ({
    restoreAnchor(key, top, child) {
      messageWindow.current?.restoreAnchor(owners.get(key) ?? key, top, child)
    },
  }), [owners])
  const hasEntries = rows.length > 0
  const pinnedRows = React.useMemo(() => {
    const pinned = activeHumanRunId ? rows.filter(entry => entry.role === "assistant" && entry.runId === activeHumanRunId &&
      Object.values(entry.pane.tools).some(tool => (tool.needId ?? tool.protocolId) === activeHumanNeedId)).map(entryKey) : []
    for (const [key, role] of interactingRows) {
      if (role === "context") pinned.push(key)
    }
    return pinned
  }, [activeHumanRunId, activeHumanNeedId, interactingRows, rows])
  const { runRows, latestAnswer } = React.useMemo(() => {
    const rows = new Map<string, string>()
    let answer: AssistantEntry | undefined
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index]
      if (entry.role !== "assistant") continue
      if (entry.runId && !rows.has(entry.runId)) rows.set(entry.runId, entryKey(entry))
      if (!answer && entry.status === "done" && hasAssistantReply(entry)) answer = entry
    }
    return { runRows: rows, latestAnswer: answer }
  }, [entries])
  const failures = React.useMemo(() => failedTurnRows(rows, modelAttempts, currentRun), [rows, modelAttempts, currentRun])
  const hasRunningRun = Boolean(runningRun)

  React.useLayoutEffect(() => {
    const content = messageContentRef.current
    if (!content || typeof ResizeObserver === "undefined") {
      return
    }

    let lastSize: { width: number; height: number } | null = null
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      if (lastSize && Math.abs(lastSize.width - width) < 0.5 && Math.abs(lastSize.height - height) < 0.5) return
      lastSize = { width, height }
      // ResizeObserver runs after layout, before paint. Deferring this write
      // to rAF paints one frame with the growing answer pushing its footer
      // down, then pulls it back on the next frame for every streamed line.
      onStreamingContentProgress()
    })

    observer.observe(content)
    return () => {
      observer.disconnect()
    }
  }, [hasEntries, hasRunningRun, isLoadingInitial, onStreamingContentProgress])

  if (!hasEntries && isLoadingInitial) {
    return (
      <div className="flex w-full flex-col gap-7 pb-8" role="status">
        <span className="sr-only">{t("chat.gateway.syncingHistory")}</span>
        {["w-2/5", "w-full", "w-4/5", "w-full"].map((width, index) => (
          <div key={index} className="space-y-3" aria-hidden="true">
            <div className={`h-4 animate-pulse rounded bg-foreground/8 ${width}`} />
            <div className="h-16 animate-pulse rounded-xl bg-foreground/5" />
          </div>
        ))}
      </div>
    )
  }

  if (!hasEntries && !runningRun) {
    return (
      <div className="flex flex-col items-center justify-center py-4 text-center">
        <p className="text-[26px] leading-8 font-medium tracking-tight text-foreground/85">Ineffable</p>
      </div>
    )
  }

  return (
    <div ref={messageContentRef} data-chat-scroll-content data-chat-entry-count={entries.length}
      className="flex w-full flex-col gap-7">
        {hasOlderEntries ? (
          <div className="flex justify-center">
            <Button
              type="button"
              size="sm"
              variant={olderEntriesError ? "outline" : "ghost"}
              className="h-8 rounded-md px-3 text-xs text-sidebar-foreground/70"
              disabled={isLoadingOlderEntries}
              onClick={onLoadOlderConversationMessagesPage}
            >
              {isLoadingOlderEntries ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : null}
              {olderEntriesError
                ? t("chat.messages.retryOlder")
                : t("chat.messages.older")}
            </Button>
            {olderEntriesError ? (
              <p className="ml-2 max-w-[220px] truncate text-xs text-destructive">
                {olderEntriesError}
              </p>
            ) : null}
          </div>
        ) : null}

        <ChatProcessDisclosureProvider>
        <ChatRowWindow items={rows} getKey={entryKey} estimateSize={estimateEntry} gap={28} windowRef={messageWindow} pinnedKeys={pinnedRows}>
          {(entry, index) => <ChatMessageRow entry={entry} isLast={index === rows.length - 1}
            failure={failures.get(entryKey(entry))}
            onRetryTurn={failures.has(entryKey(entry)) ? onRetryTurn : undefined}
            planningConversationId={planningConversationId}
            latestAnswer={entry === latestAnswer} today={today}
            contextRecords={recordsByRow.get(entryKey(entry))}
            lastInRun={entry.role === "assistant" && (!entry.runId || runRows.get(entry.runId) === entryKey(entry))}
            usage={entry.role === "assistant" && entry.runId && runRows.get(entry.runId) === entryKey(entry) &&
              canAutoCollapseAssistantProcess(entry) ? runUsage?.[entry.runId] : undefined}
            modelAttempts={modelAttempts}
            missingAttempts={unrepresentedAttempts?.get(entryKey(entry))}
            trialVerdict={trialVerdict} accessToken={accessToken}
            onImageReference={onImageReference} modelDisplayNames={modelDisplayNames} sandboxDisplayNames={sandboxDisplayNames}
            onOpenConversation={onOpenConversation} onInspectRun={onInspectRun} onApproveApproval={onApproveApproval}
            onLoadOlderContextRecords={onLoadOlderContextRecords}
            onForkReply={onForkReply} forkingReplySeq={forkingReplySeq} onReplyFeedback={onReplyFeedback}
            onRejectApproval={onRejectApproval} activeHumanRunId={activeHumanRunId} activeHumanNeedId={activeHumanNeedId} activeHumanNeedKind={activeHumanNeedKind}
            onSubmitUserInput={onSubmitUserInput} prefersReducedMotion={prefersReducedMotion} />}
        </ChatRowWindow>
        </ChatProcessDisclosureProvider>
        {runningRun ? <RunActivity key={runningRun.id} runId={runningRun.id}
          startedAt={runningRun.started_at} compacting={runningRun.id === compactingRunId}
          paused={runClockPaused} /> : null}
    </div>
  )
})

const estimateEntry = (entry: ChatEntry) => entry.role === "assistant" ? 320 : 88
const ChatMessageRow = React.memo(function ChatMessageRow({
  planningConversationId,
  entry, isLast, lastInRun, failure, onRetryTurn, latestAnswer, today, usage, modelAttempts, missingAttempts, trialVerdict, accessToken, onImageReference,
  contextRecords,
  modelDisplayNames = EMPTY_DISPLAY_NAMES, sandboxDisplayNames = EMPTY_DISPLAY_NAMES, onOpenConversation, onInspectRun,
  onForkReply, forkingReplySeq, onLoadOlderContextRecords, onReplyFeedback,
  onApproveApproval, onRejectApproval, activeHumanRunId, activeHumanNeedId, activeHumanNeedKind,
  onSubmitUserInput, prefersReducedMotion,
}: Pick<ChatMessageListProps, "onRetryTurn" | "planningConversationId" | "trialVerdict" | "accessToken" | "onImageReference" |
  "modelDisplayNames" | "sandboxDisplayNames" | "onOpenConversation" | "onInspectRun" |
  "onForkReply" | "forkingReplySeq" | "onLoadOlderContextRecords" | "onReplyFeedback" |
  "onApproveApproval" | "onRejectApproval" | "activeHumanRunId" | "activeHumanNeedId" | "activeHumanNeedKind" | "onSubmitUserInput"> & {
    failure?: FailedTurn
    entry: ChatEntry; isLast: boolean; lastInRun: boolean; latestAnswer: boolean; today: number; prefersReducedMotion: boolean; usage?: ConversationTokenReading
    modelAttempts?: ModelAttemptsByStep
    missingAttempts?: readonly ModelAttemptGroup[]
    contextRecords?: readonly ContextRecord[]
  }) {
  const { t } = useTranslation()
  const retries = React.useMemo(() => entry.role === "assistant" && modelAttempts
    ? [...modelRetryGroups(entry, modelAttempts), ...(missingAttempts ?? []).filter(showAttemptGroup)] : undefined, [entry, modelAttempts, missingAttempts])
          const showStreamingTail =
            entry.role === "assistant" &&
            entry.status === "streaming" &&
            isLast
          const showTrialVerdict =
            entry.role === "assistant" &&
            entry.status === "done" &&
            trialVerdict?.entryId === entry.id
          const answerText = React.useMemo(
            () => entry.role === "assistant" ? assistantAnswerText(entry) : "", [entry]
          )
          const showAnswerFooter =
            entry.role === "assistant" &&
            entry.status === "done" &&
            hasAssistantReply(entry, answerText)
          const duration = entry.role === "assistant" ? formatConversationDuration(entry.runDurationMs) : null

          if (needsReportSource(entry)) return null
          if (isAgentReportInput(entry)) {
            return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="agent-report">
              <AgentReportStep report={entry.inputProgress.agent_report} />
              <FailedTurnNotice failure={failure} />
            </div>
          }
          if (entry.role === "user" && entry.inputProgress?.goal_source) {
            return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="goal">
              <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <TargetIcon aria-hidden="true" className="size-4 shrink-0" />
                {t("goal.roundMarker", { round: entry.inputProgress.goal_source.round })}
              </div>
              <FailedTurnNotice failure={failure} />
            </div>
          }
          if (entry.role === "user") {
            const { text, fileReferences, skillReferences } = splitChatInput(entry.content, t("chat.composer.skillReference"))
            const visibleFiles = fileReferences.filter(ref => !entry.images?.some(image => image.version_id === ref.versionId))
            const messageBody = <SkillReferenceText text={text} references={skillReferences}
              renderText={value => <QuotedText text={value} render={part => <ConversationReferenceText text={part} open={onOpenConversation} />} />} />
            const progressLabel = inputProgressLabel(entry.inputProgress, entry.deliveryStatus)
            return (
              <div
                key={entryKey(entry)}
                data-chat-row-key={entryKey(entry)}
                data-chat-entry-role="user"
                className="flex flex-col"
              >
                <div className="flex min-w-0 max-w-[82%] flex-col items-end self-end">
                  {entry.inputProgress?.task_source ? <span className="mb-1 text-xs text-muted-foreground">{t("chat.header.taskInstruction")}</span> : null}
                  <div data-input-waiting={isWaitingGuidedInput(entry) || undefined}
                    className={cn("flex min-w-0 max-w-full flex-col items-end gap-2 transition-opacity", isWaitingGuidedInput(entry) && "opacity-50")}>
                    <ImageGallery images={entry.images ?? []} accessToken={accessToken} onReference={onImageReference} userMessage />
                    {entry.content ? <div data-user-message-text className="chat-user-bubble">
                      {entry.inputProgress?.automation_source ? <><details className="group" data-automation-instruction>
                        <summary className="cursor-pointer list-none space-y-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <span className="block text-xs text-muted-foreground">{t("presentation.automation")}</span>
                          <span className="block font-medium">{entry.inputProgress.automation_source.name || t("presentation.automation")}</span>
                          {entry.inputProgress.automation_source.summary && <span className="block line-clamp-2 text-sm text-muted-foreground">{entry.inputProgress.automation_source.summary}</span>}
                          <span className="block text-xs text-muted-foreground group-open:hidden">{t("presentation.instruction")}</span>
                        </summary>
                        <p className="mt-3 whitespace-pre-wrap wrap-break-word">{messageBody}</p>
                      </details>
                        {isWorkspaceResourceId(entry.inputProgress.automation_source.automation_id) && <OpenResource
                          target={{ kind: "automation", id: entry.inputProgress.automation_source.automation_id }}
                          className="mt-2 text-xs text-muted-foreground underline hover:text-foreground">
                          {t("automation.form.openRule")}
                        </OpenResource>}
                      </> : text && <p className="whitespace-pre-wrap wrap-break-word">{messageBody}</p>}
                      <WorkspaceFileTags references={visibleFiles} />
                    </div> : null}
                  </div>
                  <div className="chat-answer-footer flex items-center gap-1.5 pt-1">
                    <MessageTime value={entry.createdAt} today={today} />
                    {progressLabel && progressLabel !== "inputProgress.acceptedFailed" && <InputStatusIcon label={progressLabel} phase={entry.inputProgress?.phase ?? entry.deliveryStatus} />}
                    {entry.content.trim() && <Button type="button" variant="ghost" size="icon-xs"
                      aria-label={t("presentation.copyMessage")} title={t("presentation.copyMessage")}
                      onClick={() => { void copyTextToClipboard(entry.content) }}><CopyIcon aria-hidden="true" className="size-3.5" /></Button>}
                  </div>
                </div>
                <FailedTurnNotice failure={failure} onRetry={onRetryTurn} />
                {missingAttempts?.filter(showAttemptGroup).map(attempts => {
                  const attempt = attempts[attempts.length - 1]
                  return <div key={attempt.request_id} className="mt-3" data-model-attempt-anchor>
                    {attempt.run_status !== "failed" && <div className="chat-turn-summary" data-chat-turn-state={attempt.run_status}>{t(`chat.turnState.${attempt.run_status}`)}</div>}
                    <ModelAttempts attempts={attempts} />
                  </div>
                })}
              </div>
            )
          }

          if (entry.role === "system" && entry.contextRecord) {
            return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="context">
              <ContextRecordRow record={entry.contextRecord} accessToken={accessToken} />
            </div>
          }
          if (entry.role === "system" && entry.contextRecordPage?.cursor && onLoadOlderContextRecords) {
            return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="context">
              <ContextRecordPageRow onLoad={() => onLoadOlderContextRecords(entry)} />
            </div>
          }
          if (entry.role === "system" && entry.planReview && planningConversationId) {
            return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="plan-review">
              <PlanReviewCard plan={entry.planReview} conversation={planningConversationId}
                status={entry.planReviewDismissed ? t("planning.dismissed") : undefined} />
            </div>
          }
          if (entry.role === "system" && entry.goalCommand) {
            const { text, goal } = entry.goalCommand
            const state = goal?.state === "active" && goal.armed === false ? "suspended" : goal?.state
            const description = goal?.state === "cleared" ? t("goal.cleared") : goal
              ? `${t(`goal.state.${state}`)} · ${t("goal.progress", { count: goal.rounds_started, limit: goal.round_limit })}`
              : t("goal.noGoal")
            return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="goal-command" className="flex flex-col items-end gap-1.5">
              <p className="max-w-[82%] whitespace-pre-wrap break-words rounded-xl bg-muted px-3 py-2 text-sm">
                <code className="mr-1 text-primary">/goal</code>{text.slice(5)}
              </p>
              <div className="max-w-[82%] text-end text-xs text-muted-foreground">
                <span>{description}</span>
                {text === "/goal" && goal?.objective && <p className="whitespace-pre-wrap break-words">{goal.objective}</p>}
                {goal?.reason && <p>{goal.reason}</p>}
              </div>
            </div>
          }
          if (entry.role === "system" && entry.taskResult) {
            const result = entry.taskResult
            return <div key={entryKey(entry)} data-chat-row-key={entryKey(entry)} data-chat-entry-role="system" className="rounded-xl border border-border/60 px-4 py-3 text-sm">
              <div className="font-medium">{result.title}</div>
              <div className="mt-1 text-xs text-muted-foreground">{t(`chat.header.taskResult.${result.outcome}`)}</div>
              {onOpenConversation ? <Button variant="ghost" size="sm" className="mt-2" onClick={() => onOpenConversation(result.conversationId)}>{t("chat.header.openTask")}</Button> : null}
            </div>
          }

          if (entry.role === "system") {
            return (
              <div
                key={entryKey(entry)}
                data-chat-row-key={entryKey(entry)}
                data-chat-entry-role="system"
                className="flex justify-start gap-3"
              >
                <Avatar className="mt-1 size-8 border border-sidebar-border">
                  <AvatarFallback className="text-[11px]">!</AvatarFallback>
                </Avatar>
                <div className="max-w-[86%] text-sm leading-7 text-destructive">
                  <p className="whitespace-pre-wrap wrap-break-word">{entry.content}</p>
                </div>
              </div>
            )
          }

          if (entry.role === "approval") {
            const canRespond = activeHumanNeedKind === "approval" && entry.runId === activeHumanRunId && entry.needId === activeHumanNeedId
            const isBusy =
              entry.status === "approving" || entry.status === "rejecting"
            const isResolved =
              entry.status === "approved" || entry.status === "rejected" || entry.status === "dismissed"
            if (entry.planReview && planningConversationId) {
              const status = entry.status === "approved" ? t("planning.approved")
                : entry.status === "rejected" ? t("planning.revisionRequested")
                : entry.status === "dismissed" ? t("planning.dismissed") : undefined
              return <div data-chat-row-key={entryKey(entry)} data-chat-entry-role="plan-approval">
                <PlanReviewCard plan={entry.planReview} conversation={planningConversationId} status={status} />
              </div>
            }
            const approvalTitle = entry.status === "approved"
              ? "chat.messages.approvalAccepted"
              : entry.status === "rejected" ? "chat.messages.rejected"
              : entry.status === "dismissed" ? "chat.messages.approvalDismissed"
              : "chat.messages.approvalWaiting"

            return (
              <div
                key={entryKey(entry)}
                data-chat-row-key={entryKey(entry)}
                data-chat-entry-role="approval"
                className="flex justify-start gap-3"
              >
                <div className="min-w-0 flex-1 rounded-xl border border-border bg-muted/20 px-4 py-3 text-sm text-foreground">
                  <div className="space-y-1.5">
                    <p className={cn("flex items-center gap-2 text-xs font-medium", isResolved ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>
                      <ShieldAlertIcon aria-hidden="true" className="size-4 shrink-0" />
                      {t(approvalTitle)}
                    </p>
                    <p className="whitespace-pre-wrap break-words leading-6">
                      {entry.action}
                    </p>
                    {entry.executionSessionId ? (
                      <p className="break-all font-mono text-[11px] text-muted-foreground">
                        session {entry.executionSessionId}
                      </p>
                    ) : null}
                    {entry.error ? (
                      <p className="text-xs text-destructive">{entry.error}</p>
                    ) : null}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 rounded-md px-3 text-xs"
                      disabled={isBusy || isResolved || !canRespond}
                      onClick={() => onApproveApproval(entry.id)}
                    >
                      {entry.status === "approving" ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <CheckIcon className="size-3.5" />
                      )}
                      {t("chat.messages.approve")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-md px-3 text-xs"
                      disabled={isBusy || isResolved || !canRespond}
                      onClick={() => onRejectApproval(entry.id)}
                    >
                      {entry.status === "rejecting" ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <XIcon className="size-3.5" />
                      )}
                      {t("chat.messages.reject")}
                    </Button>
                  </div>
                </div>
              </div>
            )
          }

          const completedAt = showAnswerFooter ? formatCompletionTime(entry.runCompletedAt) : null
          const reply = showAnswerFooter ? assistantCanonicalReply(entry) : undefined
          const feedbackSequence = onReplyFeedback && reply && !showTrialVerdict ? reply.messageSeq : undefined
          const forkMessageSeq = onForkReply && lastInRun ? reply?.messageSeq : undefined
          const hasAnswerMetadata = Boolean(
            entry.sandboxEnvironmentId || entry.agentId ||
            entry.definitionFingerprint || entry.capabilityExposure || duration || completedAt
          )
          return (
            <div
              key={entryKey(entry)}
              data-chat-row-key={entryKey(entry)}
              data-chat-entry-role="assistant"
              className="flex w-full justify-start"
            >
              <div className="w-full min-w-0 space-y-3 pb-1 text-foreground">
                <ToolTrajectoryLink.Provider value={entry.runId && onInspectRun ? (id) => onInspectRun(entry.runId!, entryKey(entry), id) : null}>
                <WebNodeList
                  sandboxDisplayNames={sandboxDisplayNames}
                  accessToken={accessToken} onImageReference={onImageReference}
                  pane={entry.pane}
                  process={{ entry, retries, lastInRun, contextRecords,
                    forceOpen: entry.status === "error" || ["failed", "cancelled", "awaiting_human", "suspended"].includes(entry.runStatus ?? "") || Boolean(activeHumanRunId && entry.runId === activeHumanRunId),
                    duration: lastInRun ? duration : null }}
                  isStreaming={showStreamingTail}
                  prefersReducedMotion={prefersReducedMotion}
                  canRespondToUserInput={
                    Number.isSafeInteger(entry.canonicalMessageSeqEnd) && Boolean(activeHumanRunId) && entry.runId === activeHumanRunId
                  }
                  activeHumanNeedId={activeHumanNeedKind === "user_input" ? activeHumanNeedId : null}
                  onSubmitUserInput={onSubmitUserInput}
                  subagentOrder={entry.subagentOrder}
                  subagents={entry.subagents}
                /></ToolTrajectoryLink.Provider>
                <FailedTurnNotice failure={failure} onRetry={onRetryTurn} />


                {showAnswerFooter ? (
                  <div
                    className="chat-answer-footer flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 tabular-nums"
                    data-assistant-answer-footer
                    data-archived-answer={!latestAnswer && !showTrialVerdict || undefined}
                    data-agent-trial-verdict={showTrialVerdict || undefined}
                  >
                    {(answerText || showTrialVerdict || forkMessageSeq !== undefined) && (
                      <div className="flex shrink-0 items-center gap-1">
                        {answerText && <CopyAnswerButton text={answerText} />}
                        {feedbackSequence !== undefined && <>
                          <Button type="button" size="icon-sm" variant="ghost" className="chat-answer-action" aria-label={t("conversationFeedback.helpful")}
                            onClick={() => onReplyFeedback?.(feedbackSequence, true)}><ThumbsUpIcon className="size-4" /></Button>
                          <Button type="button" size="icon-sm" variant="ghost" className="chat-answer-action" aria-label={t("conversationFeedback.unhelpful")}
                            onClick={() => onReplyFeedback?.(feedbackSequence, false)}><ThumbsDownIcon className="size-4" /></Button>
                        </>}
                        {showTrialVerdict ? (
                          <>
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              className="chat-answer-action hover:text-emerald-600"
                              disabled={!trialVerdict.canAccept || trialVerdict.busyAction !== null}
                              aria-label={t("presentation.keepAgent")}
                              title={t("presentation.keepAgentHint")}
                              onClick={trialVerdict.onAccept}
                            >
                              {trialVerdict.busyAction === "accept" ? (
                                <Loader2Icon className="size-4 animate-spin" />
                              ) : (
                                <ThumbsUpIcon className="size-4" />
                              )}
                            </Button>
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              className="chat-answer-action hover:text-destructive"
                              disabled={!trialVerdict.canRollback || trialVerdict.busyAction !== null}
                              aria-label={t("presentation.restoreAgent")}
                              title={t("presentation.restoreAgentHint")}
                              onClick={trialVerdict.onRollback}
                            >
                              {trialVerdict.busyAction === "rollback" ? (
                                <Loader2Icon className="size-4 animate-spin" />
                              ) : (
                                <ThumbsDownIcon className="size-4" />
                              )}
                            </Button>
                          </>
                        ) : null}
                        {forkMessageSeq !== undefined && (
                          <Button type="button" size="icon-sm" variant="ghost" className="chat-answer-action"
                            aria-label={t("presentation.forkReply")} title={t("presentation.forkReply")}
                            aria-busy={forkingReplySeq === forkMessageSeq}
                            disabled={forkingReplySeq != null} onClick={() => onForkReply?.(forkMessageSeq)}>
                            {forkingReplySeq === forkMessageSeq
                              ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                              : <IconBranchOutlineRegular className="size-4" />}
                          </Button>
                        )}
                      </div>
                    )}

                    <AnswerDetails
                      reading={usage}
                      model={entry.modelProfileId ? (
                        <span title={entry.modelProfileId}>{modelDisplayNames[entry.modelProfileId] ?? entry.modelProfileId}</span>
                      ) : null}
                      metadata={hasAnswerMetadata ? (
                        <div
                          className="flex min-w-0 flex-col gap-2 wrap-anywhere [&_svg]:shrink-0"
                          data-answer-run-metadata
                        >
                          {entry.sandboxEnvironmentId ? (
                            <span
                              className="inline-flex items-center gap-1"
                              title={t("chat.answerMetadata.sandboxTitle", {
                                id: entry.sandboxEnvironmentId,
                              })}
                            >
                              <BoxIcon className="size-3" />
                              {sandboxDisplayNames[entry.sandboxEnvironmentId] ??
                                entry.sandboxEnvironmentId}
                            </span>
                          ) : null}
                          {entry.agentId || entry.definitionFingerprint ? (
                            <span
                              className="inline-flex items-center gap-1"
                              title={`${t("presentation.agent")}: ${entry.agentId ?? "unknown"}${entry.definitionFingerprint ? ` (${entry.definitionFingerprint})` : ""}`}
                            >
                              <BotIcon className="size-3" />
                              {entry.agentId ?? "Agent"}
                              {entry.definitionFingerprint
                                ? ` · ${entry.definitionFingerprint}`
                                : ""}
                            </span>
                          ) : null}
                          {entry.capabilityExposure ? (
                            <span
                              className="inline-flex items-center gap-1"
                              title={t("chat.answerMetadata.capabilityTitle", {
                                authorized: entry.capabilityExposure.authorizedCount,
                                initial: entry.capabilityExposure.initialExposedCount,
                                prefetched: entry.capabilityExposure.prefetchedCount,
                                activated: entry.capabilityExposure.activatedCount,
                                final: entry.capabilityExposure.finalExposedCount,
                                deferred: entry.capabilityExposure.deferredCount,
                                stable: entry.capabilityExposure.stableCount,
                                dynamic: entry.capabilityExposure.dynamicCount,
                                bytes: entry.capabilityExposure.schemaBytes,
                                hash: entry.capabilityExposure.planHash,
                              })}
                            >
                              <SparklesIcon className="size-3" />
                              {t("chat.answerMetadata.capability", {
                                mode: ({ clean: t("presentation.modeClean"), smart: t("presentation.modeSmart"), full: t("presentation.modeFull"), custom: t("presentation.modeCustom") } as Record<string, string>)[entry.capabilityExposure.mode] ?? entry.capabilityExposure.mode,
                                count: entry.capabilityExposure.finalExposedCount,
                              })}
                            </span>
                          ) : null}
                          {duration ? (
                            <span className="inline-flex items-center gap-1" title={t("presentation.duration")}>
                              <TimerIcon className="size-3" />
                              {duration}
                            </span>
                          ) : null}
                          {completedAt ? (
                            <span
                              className="inline-flex items-center gap-1"
                              title={`${t("presentation.completedAt")}: ${entry.runCompletedAt}`}
                            >
                              <Clock3Icon className="size-3" />
                              {completedAt}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    />
                    <MessageTime value={reply?.createdAt ?? entry.createdAt ?? entry.runCompletedAt} today={today} showDate />
                  </div>
                ) : null}
              </div>
            </div>
          )
})

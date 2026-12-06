import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { getConversation, type ConversationRunSummary, type ConversationUsageStatistics } from "@/lib/api/api-client"
import { normalizeAppError } from "@/lib/app/api-errors"

type StatisticsScope = { session: string | null; conversation: string | null }
type StatisticsView = StatisticsScope & { generation: number }
type StatisticsSnapshot = StatisticsView & { data: ConversationUsageStatistics }

function sameConversation(a: StatisticsScope, b: StatisticsScope) {
  return a.session === b.session && a.conversation === b.conversation
}

function sameView(a: StatisticsView, b: StatisticsView) {
  return sameConversation(a, b) && a.generation === b.generation
}

function matchesExecution(statistics: ConversationUsageStatistics, run: ConversationRunSummary | null) {
  const live = statistics.live_execution
  return !live || (run?.id === live.run_id && run.execution_epoch === live.execution_epoch)
}

const LIVE_STATISTICS_INTERVAL_MS = 1_000

export function useConversationStatistics({
  accessToken, session, conversation, view, enabled, measurementSeq, currentRun, readRun, observeRun,
}: {
  accessToken: string | null | undefined
  session: string | null
  conversation: string | null
  view: RefObject<StatisticsView>
  enabled: boolean
  measurementSeq: number
  currentRun: ConversationRunSummary | null
  readRun: (conversation: string) => ConversationRunSummary | null
  observeRun: (conversation: string, run: ConversationRunSummary) => void
}) {
  const latest = useRef<StatisticsSnapshot | null>(null)
  const [snapshot, setSnapshot] = useState<StatisticsSnapshot | null>(null)
  const requested = useRef<(StatisticsScope & { seq: number }) | null>(null)
  const scheduleRef = useRef<(() => void) | null>(null)
  const requestStatistics = useCallback((seq: number) => {
    if (!Number.isSafeInteger(seq) || seq <= 0 || !view.current.conversation) return
    const { session, conversation } = view.current
    const previous = requested.current
    if (previous && sameConversation(previous, view.current) && previous.seq >= seq) return
    requested.current = { session, conversation, seq }
    scheduleRef.current?.()
  }, [view])

  const acceptStatistics = useCallback((expected: StatisticsView, data?: ConversationUsageStatistics | null) => {
    if (!data || !expected.conversation || !sameView(expected, view.current)) return false
    const run = readRun(expected.conversation)
    if (!matchesExecution(data, run) || (data.live_execution && (data.as_of_seq ?? 0) < (run?.lifecycle_seq ?? 0))) return false
    const previous = latest.current
    if (previous && sameConversation(previous, expected) &&
        (previous.data.as_of_seq ?? -1) > (data.as_of_seq ?? -1)) return true
    const next = { ...expected, data }
    latest.current = next
    setSnapshot(next)
    return true
  }, [readRun, view])

  useEffect(() => {
    if (!enabled || !accessToken || !conversation) return
    const token = accessToken
    const targetConversation = conversation
    const scope = { session, conversation: targetConversation }
    const controller = new AbortController()
    let timer: number | undefined
    let inFlight = false
    let finishedSeq = 0
    let retriedSeq = 0
    let lastStarted = Number.NEGATIVE_INFINITY
    let execution = readRun(targetConversation)
    function uncoveredSeq() {
      const target = requested.current
      if (!target || !sameConversation(target, scope)) return 0
      const previous = latest.current
      const covered = previous && sameConversation(previous, scope) && matchesExecution(previous.data, readRun(targetConversation))
        ? previous.data.as_of_seq ?? 0 : 0
      return target.seq > Math.max(finishedSeq, covered) ? target.seq : 0
    }
    function schedule() {
      if (controller.signal.aborted || timer !== undefined || inFlight) return
      const run = readRun(targetConversation)
      if (execution?.id !== run?.id || execution?.execution_epoch !== run?.execution_epoch) {
        execution = run
        retriedSeq = 0
        finishedSeq = 0
      }
      if (uncoveredSeq() === 0) return
      timer = window.setTimeout(() => { void read() }, Math.max(0, lastStarted + LIVE_STATISTICS_INTERVAL_MS - performance.now()))
    }
    async function read() {
      timer = undefined
      const expected = view.current
      const seq = uncoveredSeq()
      if (seq === 0 || !sameConversation(expected, scope) || controller.signal.aborted) return
      inFlight = true
      lastStarted = performance.now()
      let retryable = false
      try {
        const detail = await getConversation(token, targetConversation, {
          includeStatistics: true,
          signal: controller.signal,
        })
        if (!controller.signal.aborted && detail.id === targetConversation && sameView(expected, view.current)) {
          const data = detail.statistics
          // History recovery can cover both the run start and its measurement.
          const run = detail.current_run
          if (data?.live_execution && run?.status === "streaming" && matchesExecution(data, run) &&
              !matchesExecution(data, readRun(targetConversation))) {
            observeRun(targetConversation, run)
          }
          const applied = acceptStatistics(expected, data)
          const covered = data?.as_of_seq
          retryable = covered != null && (!applied || covered < seq)
        }
      } catch (error) {
        retryable = normalizeAppError(error).recoverable === true
      } finally {
        if (retryable && seq > retriedSeq) retriedSeq = seq
        else finishedSeq = Math.max(seq, finishedSeq)
        inFlight = false
        schedule()
      }
    }
    scheduleRef.current = schedule
    schedule()
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
      scheduleRef.current = null
    }
  }, [accessToken, acceptStatistics, conversation, enabled, observeRun, readRun, session, view])

  const runId = currentRun?.id
  const executionEpoch = currentRun?.execution_epoch
  useEffect(() => {
    requestStatistics(measurementSeq)
    if (runId && executionEpoch != null) scheduleRef.current?.()
  }, [conversation, executionEpoch, measurementSeq, requestStatistics, runId, session])

  const statistics = snapshot && sameConversation(snapshot, { session, conversation }) && matchesExecution(snapshot.data, currentRun)
    ? snapshot.data : null
  return { statistics, acceptStatistics, requestStatistics }
}

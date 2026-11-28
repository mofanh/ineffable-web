import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { getConversation, type ConversationUsageStatistics } from "@/lib/api/api-client"

type StatisticsView = { session: string | null; conversation: string | null; generation: number }
type StatisticsSnapshot = StatisticsView & { data: ConversationUsageStatistics }

function sameView(a: StatisticsView, b: StatisticsView) {
  return a.session === b.session && a.conversation === b.conversation && a.generation === b.generation
}

const LIVE_STATISTICS_INTERVAL_MS = 1_000

export function useConversationStatistics({
  accessToken, session, conversation, view, enabled, measurementSeq,
}: {
  accessToken: string | null | undefined
  session: string | null
  conversation: string | null
  view: RefObject<StatisticsView>
  enabled: boolean
  measurementSeq: number
}) {
  const latest = useRef<StatisticsSnapshot | null>(null)
  const [snapshot, setSnapshot] = useState<StatisticsSnapshot | null>(null)
  const scheduleRef = useRef<((seq: number) => void) | null>(null)
  const requestStatistics = useCallback((seq: number) => { scheduleRef.current?.(seq) }, [])

  const acceptStatistics = useCallback((expected: StatisticsView, data?: ConversationUsageStatistics | null) => {
    if (!data || !sameView(expected, view.current)) return
    const previous = latest.current
    if (previous && previous.session === expected.session && previous.conversation === expected.conversation &&
        (previous.data.as_of_seq ?? -1) > (data.as_of_seq ?? -1)) return
    const next = { ...expected, data }
    latest.current = next
    setSnapshot(next)
  }, [view])

  useEffect(() => {
    if (!enabled || !accessToken || !conversation) return
    const token = accessToken
    const targetConversation = conversation
    const controller = new AbortController()
    let timer: number | undefined
    let inFlight = false
    let wantedSeq = 0
    let lastStarted = Number.NEGATIVE_INFINITY
    function covered() {
      const previous = latest.current
      return previous && previous.session === session && previous.conversation === targetConversation &&
        wantedSeq <= (previous.data.as_of_seq ?? -1)
    }
    function schedule() {
      if (controller.signal.aborted || timer !== undefined || inFlight || wantedSeq === 0) return
      if (covered()) {
        wantedSeq = 0
        return
      }
      timer = window.setTimeout(() => { void read() }, Math.max(0, lastStarted + LIVE_STATISTICS_INTERVAL_MS - performance.now()))
    }
    async function read() {
      timer = undefined
      const expected = view.current
      if (expected.session !== session || expected.conversation !== targetConversation || controller.signal.aborted) return
      const needsRead = !covered()
      wantedSeq = 0
      if (!needsRead) return
      inFlight = true
      lastStarted = performance.now()
      try {
        const detail = await getConversation(token, targetConversation, {
          includeStatistics: true,
          signal: controller.signal,
        })
        if (!controller.signal.aborted && detail.id === targetConversation) acceptStatistics(expected, detail.statistics)
      } catch {
        // The next measurement or ordinary conversation reconciliation can refresh the reading.
      } finally {
        inFlight = false
        schedule()
      }
    }
    scheduleRef.current = seq => {
      wantedSeq = Math.max(wantedSeq, seq)
      schedule()
    }
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
      scheduleRef.current = null
    }
  }, [accessToken, acceptStatistics, conversation, enabled, session, view])

  useEffect(() => {
    requestStatistics(measurementSeq)
  }, [accessToken, conversation, enabled, measurementSeq, requestStatistics, session])

  const statistics = snapshot && snapshot.session === session && snapshot.conversation === conversation ? snapshot.data : null
  return { statistics, acceptStatistics, requestStatistics }
}

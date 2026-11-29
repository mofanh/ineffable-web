import { bindOptimisticUserMessage } from "./pending-input.ts"
import { mergeAssistantSegments } from "./assistant-segments"
import { prependAssistantHistory } from "./chat-history.ts"
import { mergeInputProgress, type InputProgress } from "./input-progress.ts"
import { reconcileHumanInputAnswers } from "./human-input-timeline.ts"
import { isEarlierContextCursor, type ContextRecordCursor } from "./context-records"
import { chatEntryIdentity as timelineIdentity, type AssistantEntry, type ChatEntry, type SystemEntry } from "../gateway-chat-types.ts"

/** Display projection of the run reducer's accepted fact, never a new verdict.
 * Compose at the read boundary, including lifecycle changes without new content. */
export function projectAcceptedRunStatus(entries: ChatEntry[], run: { id: string; status: string } | null | undefined) {
  if (!run) return entries
  let changed = false
  const projected = entries.map(entry => {
    if (entry.role !== "assistant" || entry.runId !== run.id || entry.runStatus === run.status) return entry
    changed = true
    return { ...entry, runStatus: run.status }
  })
  return changed ? projected : entries
}

function isLocalAssistantEntry(entry: ChatEntry): entry is AssistantEntry {
  return entry.role === "assistant" && entry.id.startsWith("assistant-")
}

function timelineSequence(entry: ChatEntry) {
  return Number.isSafeInteger(entry.timelineSeq) ? entry.timelineSeq! : null
}

function contextOrder(entry: ChatEntry) {
  return entry.role === "system" ? entry.contextRecord?.seq ?? (entry.contextRecordPage ? 0 : null) : null
}

export type QueuedInputIdentity = { messageId: string; runId: string | null; pendingId?: number; cancelled?: boolean; inTimeline?: boolean }

function visibleTimelineEntries(entries: ChatEntry[], queuedInputs: readonly QueuedInputIdentity[] = []) {
  const queued = new Map(queuedInputs.map((input) => [`message:${input.messageId}`, input]))
  return entries.flatMap<ChatEntry>((entry) => {
    if (entry.role !== "user" || entry.inputProgress?.phase === "accepted") return [entry]
    if (entry.inputProgress?.phase === "cancelled") return []
    const pending = queued.get(timelineIdentity(entry))
    if (pending?.cancelled) return []
    if (pending && (!entry.inputProgress?.run_id || entry.inputProgress.run_id === pending.runId)) {
      if (!pending.inTimeline) return []
      // Placement and its label consume the same accepted queue snapshot.
      return [entry.inputProgress?.phase === "queued"
        ? {...entry,inputProgress:{...entry.inputProgress,queued_in_timeline:true}}
        : entry]
    }
    return entry.inputProgress?.kind !== "pre_input" || entry.inputProgress.queued_in_timeline === true || !["queued", "cancelled"].includes(entry.inputProgress.phase) ? [entry] : []
  })
}

function sortTimeline(entries: ChatEntry[]) {
  return entries
    .map((entry, index) => ({ entry, index, seq: timelineSequence(entry) }))
    .sort((left, right) => {
      if (left.seq != null && right.seq != null && left.seq !== right.seq) {
        return left.seq - right.seq
      }
      if (left.seq != null && left.seq === right.seq) {
        const leftContext = contextOrder(left.entry)
        const rightContext = contextOrder(right.entry)
        if (leftContext !== null && rightContext !== null) return leftContext - rightContext
        if (leftContext !== null || rightContext !== null) return leftContext !== null ? 1 : -1
      }
      // An answer anchored at input.seq + 1 precedes a later user input
      // allocated that same sequence. Never let arrival order decide ownership.
      if (left.seq != null && left.seq === right.seq && left.entry.role !== right.entry.role) {
        if (left.entry.role === "assistant") return -1
        if (right.entry.role === "assistant") return 1
      }
      if (left.seq != null && right.seq == null) return -1
      if (left.seq == null && right.seq != null) return 1
      return left.index - right.index
    })
    .map(({ entry }) => entry)
}

/** Bind request correlation before canonical identity reconciliation, including HTTP/SSE races. */
function bindRequestMessages(entries: ChatEntry[], facts: readonly InputProgress[]) {
  const identities = new Map(facts.flatMap(progress => progress.input_request_id ? [[progress.input_request_id, `message:${progress.message_id}`] as const] : []))
  if (!identities.size) return entries
  const canonical = new Set(entries.map(timelineIdentity))
  return entries.flatMap<ChatEntry>(entry => {
    if (entry.role !== "user") return [entry]
    // Correlation binds local drafts only; never collapse distinct canonical
    // messages when a client reuses a request UUID (it is not an idempotency key).
    if (timelineIdentity(entry).startsWith("message:")) return [entry]
    const identity = identities.get(entry.inputRequestId ?? entry.inputProgress?.input_request_id ?? "")
    if (!identity || timelineIdentity(entry) === identity) return [entry]
    if (canonical.has(identity)) return []
    canonical.add(identity)
    return [{ ...entry, id:identity, timelineUnitId:identity, deliveryStatus:"received" as const }]
  })
}

export type CanonicalAssistantHandoff = {
  runId: string
  messageSeqEnd: number
}

export function hasCanonicalAssistantHandoff(
  entries: ChatEntry[],
  handoff: CanonicalAssistantHandoff
) {
  return entries.some(
    (entry) =>
      entry.role === "assistant" &&
      entry.runId === handoff.runId &&
      (entry.canonicalMessageSeqEnd ?? -1) >= handoff.messageSeqEnd
  )
}

export type ConversationTimelineAction =
  | { type: "assistant-entry"; entry: AssistantEntry }
  | { type: "context-record"; entry: Extract<ChatEntry, { role: "system" }> }
  | { type: "context-page"; id: string; cursor: ContextRecordCursor; next: ContextRecordCursor | null; entries: SystemEntry[] }
  | { type: "user-entry"; entry: Extract<ChatEntry, { role: "user" }> }
  | { type: "pending-inputs"; inputs: QueuedInputIdentity[]; progress?: InputProgress[] }
  | { type: "input-receipt"; optimisticId: string; messageId: string }
  | { type: "input-progress"; progress: InputProgress; content?: string; awaitingReportSource?: boolean }
  | { type: "hydrate"; entries: ChatEntry[] }
  | {
      type: "canonical-patch"
      entries: ChatEntry[]
      handoff?: CanonicalAssistantHandoff | null
    }
  | { type: "prepend-history"; entries: ChatEntry[] }

/**
 * The only canonical/history merge boundary for a conversation timeline.
 * Identity and ordering come from the Gateway transcript contract. Live units
 * remain provisional until a canonical unit explicitly confirms their run.
 */
export function reduceConversationTimeline(
  current: ChatEntry[],
  action: ConversationTimelineAction,
  queuedInputs: readonly QueuedInputIdentity[] = []
) {
  if (action.type === "context-record") {
    const entry = action.entry
    if (current.some(existing => timelineIdentity(existing) === timelineIdentity(entry))) return current
    return sortTimeline([...current, entry])
  }
  if (action.type === "context-page") {
    const { id, cursor } = action
    const index = current.findIndex(entry => entry.role === "system" &&
      entry.id === id && entry.contextRecordPage?.cursor === cursor)
    if (index < 0) return current
    const known = new Set(current.map(timelineIdentity))
    const entries = action.entries.filter(entry => !known.has(timelineIdentity(entry)))
    const next = current.slice()
    next[index] = { ...(current[index] as SystemEntry), contextRecordPage: { cursor: action.next } }
    return sortTimeline([...next, ...entries])
  }
  if (action.type === "user-entry") {
    const entry = action.entry
    // Ordinary HTTP envelopes can lag behind canonical history or acceptance.
    const requestId = entry.inputRequestId ?? entry.inputProgress?.input_request_id
    if (current.some(existing => existing.role === "user" && (
      timelineIdentity(existing) === timelineIdentity(entry) ||
      (requestId && !timelineIdentity(entry).startsWith("message:") && (existing.inputRequestId ?? existing.inputProgress?.input_request_id) === requestId)
    ))) return current
    return sortTimeline(visibleTimelineEntries([...current, entry], queuedInputs))
  }
  if (action.type === "input-receipt") return bindOptimisticUserMessage(current, action.optimisticId, action.messageId)
  if (action.type === "assistant-entry") {
    const entry = action.entry
    const index = current.findIndex((candidate) => candidate.id === entry.id)
    if (index < 0) return sortTimeline([...current, entry])
    const previous = current[index]
    if (previous === entry) return current
    const next = [...current]
    next[index] = entry
    return previous.timelineSeq === entry.timelineSeq ? next : sortTimeline(next)
  }
  if (action.type === "pending-inputs") {
    const facts = action.progress ?? []
    const byMessage = new Map(facts.map(progress => [`message:${progress.message_id}`, progress]))
    const next = bindRequestMessages(current, facts).map(entry => {
      const progress = byMessage.get(timelineIdentity(entry))
      return entry.role === "user" && progress ? { ...entry, images:entry.images?.length ? entry.images : progress.images,
        inputProgress:mergeInputProgress(entry.inputProgress, progress), timelineSeq:progress.message_seq ?? entry.timelineSeq } : entry
    })
    return sortTimeline(visibleTimelineEntries(next, action.inputs))
  }
  if (action.type === "input-progress") {
    const { progress, awaitingReportSource } = action
    const identity = `message:${progress.message_id}`
    const next = bindRequestMessages(current, [progress]).map((entry) => entry.role === "user" && timelineIdentity(entry) === identity
      ? { ...entry, timelineSeq: progress.message_seq ?? entry.timelineSeq,
          images: entry.images?.length ? entry.images : progress.images,
          awaitingReportSource: entry.awaitingReportSource || awaitingReportSource,
          inputProgress: mergeInputProgress(entry.inputProgress, progress), deliveryStatus: "received" as const }
      : entry)
    const content = action.content ?? progress.agent_report?.content
    if (!next.some((entry) => timelineIdentity(entry) === identity) && (content != null || progress.images?.length)) {
      next.push({ id: identity, timelineUnitId: identity, role: "user", content: content ?? "", images: progress.images, awaitingReportSource: action.awaitingReportSource,
        timelineSeq: progress.message_seq, inputProgress: progress, deliveryStatus: "received" })
    }
    return sortTimeline(visibleTimelineEntries(next, queuedInputs))
  }
  current = bindRequestMessages(current, action.entries.flatMap(entry => entry.role === "user" && entry.inputProgress ? [entry.inputProgress] : []))
  const previousUsers = new Map(current.filter((entry) => entry.role === "user").map((entry) => [timelineIdentity(entry), entry]))
  const previousContextPages = new Map(current.flatMap(entry =>
    entry.role === "system" && entry.contextRecordPage ? [[entry.id, entry] as const] : []))
  action = { ...action, entries: action.entries.map((entry) => {
    if (entry.role === "system" && entry.contextRecordPage?.cursor) {
      const previous = previousContextPages.get(entry.id)
      if (previous) {
        const cursor = previous.contextRecordPage?.cursor
        if (!cursor || !isEarlierContextCursor(entry.contextRecordPage.cursor, cursor)) return previous
      }
    }
    if (entry.role !== "user") return entry
    const previous = previousUsers.get(timelineIdentity(entry))
    return previous?.role === "user" ? { ...entry, inputProgress: mergeInputProgress(previous.inputProgress, entry.inputProgress) } : entry
  }) }
  if (action.type === "hydrate") {
    return reconcileHumanInputAnswers(sortTimeline(visibleTimelineEntries(action.entries, queuedInputs)))
  }

  const handoff = action.type === "canonical-patch" ? action.handoff : null
  const handoffConfirmed = handoff
    ? hasCanonicalAssistantHandoff(action.entries, handoff)
    : true
  const projectedCandidates =
    handoff && !handoffConfirmed
      ? action.entries.filter(
          (entry) =>
            entry.role !== "assistant" || entry.runId !== handoff.runId
        )
      : action.entries
  const candidates = projectedCandidates.filter((incoming) => {
    if (action.type !== "canonical-patch" || incoming.role !== "assistant" ||
        (handoff && handoffConfirmed)) return true
    return !current.some((entry) => entry.role === "assistant" &&
      (timelineIdentity(entry) === timelineIdentity(incoming) ||
        (isLocalAssistantEntry(entry) && entry.runId === incoming.runId)) &&
      (entry.eventCoverage ?? 0) > (incoming.eventCoverage ?? 0))
  })
  const localBoundaries = new Map(current.flatMap((entry) =>
    isLocalAssistantEntry(entry) && entry.humanInputBoundarySeq != null
      ? [[timelineIdentity(entry), entry.humanInputBoundarySeq] as const] : []
  ))
  const incoming = candidates.filter((entry) => {
    const boundary = localBoundaries.get(timelineIdentity(entry))
    return boundary == null || entry.role !== "assistant" ||
      (entry.canonicalMessageSeqEnd ?? -1) > boundary
  })
  if (action.type === "prepend-history") {
    const existing = new Map(current.map(entry => [timelineIdentity(entry), entry]))
    for (let index = 0; index < incoming.length; index++) {
      const older = incoming[index]
      const live = existing.get(timelineIdentity(older))
      if (older.role === "assistant" && live?.role === "assistant") {
        incoming[index] = prependAssistantHistory(live, older)
      }
    }
  }
  if (action.type === "canonical-patch") {
    const existing = new Map(current.map(entry => [timelineIdentity(entry), entry]))
    for (let index = 0; index < incoming.length; index++) {
      const next = incoming[index]
      if (next.role !== "assistant") continue
      const previous = existing.get(timelineIdentity(next)) ?? current.find(entry =>
        isLocalAssistantEntry(entry) && entry.runId === next.runId &&
        (!entry.timelineUnitId || entry.timelineUnitId === next.timelineUnitId))
      if (next.role !== "assistant" || previous?.role !== "assistant") continue
      if (previous.segments || next.segments) {
        incoming[index] = mergeAssistantSegments(previous, next)
        continue
      }
      if (!next.historyMessages?.length) continue
      const nextIds = new Set(next.historyMessages.map(message => message.id))
      const overlap = previous.historyMessages?.findIndex(message => nextIds.has(message.id)) ?? -1
      const firstSequence = Math.min(...next.historyMessages.map(message => message.canonical_seq ?? Infinity))
      const prefix = overlap >= 0
        ? previous.historyMessages!.slice(0, overlap)
        : previous.historyMessages?.filter(message => message.canonical_seq != null &&
            Number.isFinite(firstSequence) && message.canonical_seq < firstSequence) ?? []
      incoming[index] = prependAssistantHistory(next, { ...previous, historyMessages: prefix })
    }
  }
  const incomingIdentities = new Set(incoming.map(timelineIdentity))
  const incomingAssistantRunIds = new Set(
    incoming.flatMap((entry) =>
      entry.role === "assistant" && entry.runId ? [entry.runId] : []
    )
  )

  const retained = current.filter((entry) => {
    if (incomingIdentities.has(timelineIdentity(entry))) {
      if (isLocalAssistantEntry(entry) && entry.humanInputBoundarySeq != null &&
          !incoming.some((candidate) => candidate.role === "assistant" &&
            candidate.timelineUnitId === entry.timelineUnitId &&
            (candidate.canonicalMessageSeqEnd ?? -1) > entry.humanInputBoundarySeq!)) return true
      return false
    }
    if (
      action.type === "canonical-patch" &&
      isLocalAssistantEntry(entry) &&
      entry.runId &&
      incomingAssistantRunIds.has(entry.runId)
    ) {
      if (entry.humanInputBoundarySeq != null && !incoming.some((candidate) =>
        candidate.role === "assistant" && candidate.timelineUnitId === entry.timelineUnitId &&
        (candidate.canonicalMessageSeqEnd ?? -1) > entry.humanInputBoundarySeq!
      )) return true
      return Boolean(
        handoff && entry.runId === handoff.runId && !handoffConfirmed
      )
    }
    return true
  })

  return reconcileHumanInputAnswers(sortTimeline(visibleTimelineEntries([...retained, ...incoming], queuedInputs)))
}

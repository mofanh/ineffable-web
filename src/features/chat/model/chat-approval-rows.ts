import type { ToolCallView } from "../chat-pane-state"
import { chatEntryIdentity, type ApprovalEntry, type AssistantEntry, type ChatEntry } from "../gateway-chat-types"
import { assistantCanonicalReply, finalAssistantBlockIds, hasSettledProcess } from "./assistant-process"

type ApprovedInput = { approvalId: string; inputId: string; runId: string; seq: number }

/** Only the first settlement carries the need. Extend it to peers only when
 * the complete unstarted batch is present in the same runtime segment. */
function approvalTools(
  entry: AssistantEntry,
  approvals: Map<string, ApprovalEntry>,
  byRow: Map<string, ToolCallView[]>,
  answered: ReadonlyMap<string, number>,
) {
  const continued = new Set<string>()
  const hidden = new Set<string>()
  for (const segment of Object.values(entry.segments ?? { current: entry })) {
    const tools = Object.values(segment.pane.tools)
    for (const tool of tools) {
      if (!tool.approval || tool.settlementStatus !== "not_started" || tool.runId !== entry.runId) continue
      const approval = approvals.get(tool.approval.needId)
      if (!approval || byRow.has(approval.id)) continue
      const completeBatch = segment.segmentIdentity && tool.approval.batchSize === tools.length &&
        tools.every(peer => peer.runId === entry.runId && peer.settlementStatus === "not_started" &&
          (!peer.approval || peer === tool))
      const batch = completeBatch ? tools : [tool]
      byRow.set(approval.id, batch)
      const receiptSeq = answered.get(approval.id)
      for (const member of batch) {
        hidden.add(member.id)
        if (receiptSeq != null && segment.canonicalMessageSeqEnd != null &&
            segment.canonicalMessageSeqEnd < receiptSeq) continued.add(member.id)
      }
    }
  }
  if (!hidden.size) return entry
  const blockOrder = entry.pane.blockOrder.filter(id => {
    const block = entry.pane.blocks[id]
    return block.type !== "tool" || !hidden.has(block.toolId)
  })
  return { ...entry, pane: { ...entry.pane, blockOrder },
    approvalProcess: { answeredToolIds: continued } }
}

function confirmsContinuation(entry: AssistantEntry, input: ApprovedInput) {
  if (entry.runId !== input.runId || entry.runStatus !== "completed" || !hasSettledProcess(entry)) return false
  const first = entry.reportTurn?.[0] ?? entry
  if (first.role !== "assistant") return false
  const segments = Object.values(first.segments ?? { first })
  if (!segments.every(part => part.canonicalReplyTo?.seq === input.seq &&
      `message:${part.canonicalReplyTo.id}` === input.inputId)) return false
  if (entry.approvalProcess) return entry.approvalProcess.answeredToolIds.size > 0
  return !!assistantCanonicalReply(entry) && finalAssistantBlockIds(entry).size > 0
}

/** Dialogue only. Keep the canonical input boundary, original tool records
 * and trajectory intact, even when a receipt arrives before the request. */
export function projectChatApprovals(entries: ChatEntry[], owners: Map<string, string>) {
  const byRun = new Map<string, Map<string, ApprovalEntry>>()
  const toolsByApproval = new Map<string, ToolCallView[]>()
  for (const entry of entries) {
    if (entry.role !== "approval" || !entry.runId || entry.planReview || entry.action === "plan_review") continue
    const approvals = byRun.get(entry.runId) ?? new Map<string, ApprovalEntry>()
    approvals.set(entry.needId, entry)
    byRun.set(entry.runId, approvals)
  }
  if (!byRun.size) return { rows: entries, toolsByApproval }
  const rows: ChatEntry[] = []
  const resumed = new Map<string, ApprovedInput>()
  for (const entry of entries) {
    if (entry.role === "user" && entry.humanInputResponse?.kind === "approval" && !entry.images?.length) {
      const decision = entry.humanInputResponse
      const approval = byRun.get(decision.runId)?.get(decision.needId)
      if (approval && typeof decision.approved === "boolean" &&
          approval.status === (decision.approved ? "approved" : "rejected")) {
        const inputId = chatEntryIdentity(entry)
        owners.set(inputId, approval.id)
        if (decision.approved && entry.timelineSeq != null && Number.isSafeInteger(entry.timelineSeq)) {
          resumed.set(`run:${decision.runId}:anchor:${entry.timelineSeq + 1}`,
            { approvalId: approval.id, inputId, runId: decision.runId, seq: entry.timelineSeq })
        }
        continue
      }
    }
    rows.push(entry)
  }
  // Follow only proven approval links backwards, including consecutive approvals.
  // Each side keeps its own timeline identity, controls and answer metadata.
  const answered = new Map<string, number>()
  for (let index = rows.length - 1; index >= 0; index--) {
    const entry = rows[index]
    if (entry.role !== "assistant" || !entry.runId) continue
    const approvals = byRun.get(entry.runId)
    if (!approvals) continue
    const row = approvalTools(entry, approvals, toolsByApproval, answered)
    rows[index] = row
    const input = resumed.get(chatEntryIdentity(entry))
    if (input && confirmsContinuation(row, input)) answered.set(input.approvalId, input.seq)
  }
  return { rows, toolsByApproval }
}

import type { ToolCallView } from "../chat-pane-state"
import { chatEntryIdentity, type ApprovalEntry, type AssistantEntry, type ChatEntry } from "../gateway-chat-types"

/** Only the first settlement carries the need. Extend it to peers only when
 * the complete unstarted batch is present in the same runtime segment. */
function approvalTools(entry: AssistantEntry, approvals: Map<string, ApprovalEntry>, byRow: Map<string, ToolCallView[]>) {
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
      for (const member of batch) hidden.add(member.id)
    }
  }
  if (!hidden.size) return entry
  const blockOrder = entry.pane.blockOrder.filter(id => {
    const block = entry.pane.blocks[id]
    return block.type !== "tool" || !hidden.has(block.toolId)
  })
  return { ...entry, pane: { ...entry.pane, blockOrder } }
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
  for (const entry of entries) {
    if (entry.role === "user" && entry.humanInputResponse?.kind === "approval" && !entry.images?.length) {
      const decision = entry.humanInputResponse
      const approval = byRun.get(decision.runId)?.get(decision.needId)
      if (approval && typeof decision.approved === "boolean" &&
          approval.status === (decision.approved ? "approved" : "rejected")) {
        owners.set(chatEntryIdentity(entry), approval.id)
        continue
      }
    }
    const approvals = entry.role === "assistant" && entry.runId ? byRun.get(entry.runId) : undefined
    rows.push(entry.role === "assistant" && approvals ? approvalTools(entry, approvals, toolsByApproval) : entry)
  }
  return { rows, toolsByApproval }
}

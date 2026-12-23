import * as React from "react"
import { useTranslation } from "react-i18next"
import { modelRetryGroups, type ModelAttemptsByStep } from "../model/conversation-model-measurements"
import type { ConversationModelAttempt } from "@/lib/api/api-client"
import type { AssistantEntry } from "../gateway-chat-types"
import type { WebNodeView } from "../web-node"
import { historyPosition, processRanges, withProcessRows } from "../model/history-process"
import { HistoryReadStatus, useHistoryRows } from "./use-history-rows"
import { turnDisclosureId, projectAssistantProcessItems, projectAssistantProcessLayout, type AssistantProcessGroup, type AssistantProcessItem } from "../model/assistant-process"
import type { ContextRecord } from "../model/context-records"
import { ChatProcessButton, ChatTurnSummary, useChatProcessDisclosures, useProcessConsolidation } from "./chat-process"
import { ChatRowWindow } from "./chat-row-window"
import { ModelAttempts } from "./model-attempts"
import { ContextRecordRow } from "./context-record-row"

type Row = { key: string; node: AssistantProcessItem; detail: boolean } | { key: string; group: AssistantProcessGroup }
const rowKey = (row: Row) => row.key
const estimateRow = (row: Row) => "group" in row || "contextRecord" in row.node ? 32 : 120
const PROCESS_ROW_GAP = 4
const GROUP_MEMBER_GAP = 8
const RESPONSE_GAP = 12
const TURN_SUMMARY_GAP = 16

function isContent(row: Row) {
  return "node" in row && !row.detail
}

function processRowGap(row: Row, previous?: Row) {
  if (previous && "group" in previous && previous.group.nodeIds.has(row.key)) return GROUP_MEMBER_GAP
  if (isContent(row) || (previous && isContent(previous))) return RESPONSE_GAP
  return PROCESS_ROW_GAP
}

/** One ordered window for nodes and their disclosure controls. Expanding keeps
 * original node identity/order and never remounts a second renderer hierarchy. */
export function ChatProcessNodes({ entry: source, nodes: original, projectHistory, contextRecords, accessToken, eligible, forceOpen, duration, lastInRun, hasApprovalCard, retries, modelAttempts, pinnedKeys, activeNeedId, children }: {
  entry: AssistantEntry
  projectHistory: (entry: AssistantEntry) => WebNodeView[]
  nodes: WebNodeView[]
  contextRecords?: readonly ContextRecord[]
  accessToken?: string | null
  eligible: (node: WebNodeView) => boolean
  forceOpen: boolean
  duration: string | null
  lastInRun: boolean
  hasApprovalCard: boolean
  modelAttempts?: ModelAttemptsByStep
  retries?: readonly (readonly ConversationModelAttempt[])[]
  pinnedKeys: string[]
  activeNeedId?: string | null
  children: (node: WebNodeView) => React.ReactNode
}) {
  const { t } = useTranslation()
  const ranges = React.useMemo(() => processRanges(source), [source])
  const deferred = ranges.length > 0
  const locked = forceOpen && !(deferred && source.runStatus === "failed")
  const { isExpanded, toggle, reveal } = useChatProcessDisclosures(locked)
  const open = deferred && isExpanded({ id: turnDisclosureId(source), nodeIds: new Set() })
  const index = useHistoryRows(accessToken, open ? ranges : [])
  const entry = React.useMemo(() => withProcessRows(source, index.rows, true), [source, index.rows])
  const nodes = React.useMemo(() => source === entry ? original : projectHistory(entry), [source, entry, original, projectHistory])
  const items = React.useMemo(() => projectAssistantProcessItems(entry, nodes, contextRecords), [entry, nodes, contextRecords])
  const requested = React.useMemo(() => projectAssistantProcessLayout(entry, items, eligible, activeNeedId), [entry, items, eligible, activeNeedId])
  const rootRef = React.useRef<HTMLDivElement>(null)
  const consolidate = useProcessConsolidation(requested.consolidated, rootRef)
  const layout = React.useMemo(() => requested.consolidated && !consolidate
    ? projectAssistantProcessLayout(entry, items, eligible, activeNeedId, false) : requested,
  [entry, items, eligible, activeNeedId, requested, consolidate])
  const { turnGroup } = layout
  const stopped = entry.runStatus === "cancelled"
  const showGroups = !turnGroup || isExpanded(turnGroup)
  const nested = !stopped || deferred
  const expanded = open && index.rows.size ? layout.groups.filter(isExpanded) : []
  const details = useHistoryRows(accessToken, expanded.flatMap(group => processRanges(entry, group.nodeIds)))
  const resolvedTools = React.useMemo(() => {
    const ids = new Set<string>()
    for (const group of layout.groups) {
      if (!details.rows.size) break
      const requests = processRanges(entry, group.nodeIds)
      if (requests.length && requests.every(r => details.rows.get(r.marker)?.some(m => historyPosition(m,r.replay) === r.through))) {
        for (const id of group.nodeIds) ids.add(id)
      }
    }
    return ids
  }, [entry, layout.groups, details.rows])
  const visibleItems = React.useMemo(() => {
    if (!details.rows.size) return items
    const full = withProcessRows(entry, details.rows, true)
    return projectAssistantProcessItems(full, projectHistory(full), contextRecords)
  }, [details.rows, entry, items, projectHistory, contextRecords])
  const [focusedRow, setFocusedRow] = React.useState<string | null>(null)
  const controls = React.useId()
  const inserted = new Set<string>()
  const rows: Row[] = []
  for (const node of visibleItems) {
    const group = layout.membership.get(node.nodeId)
    if (!showGroups && turnGroup?.nodeIds.has(node.nodeId)) continue
    if (group && nested && !inserted.has(group.id)) {
      inserted.add(group.id)
      rows.push({ key: group.id, group })
    }
    if (group && deferred && !("contextRecord" in node) && node.renderer === "tool" && !resolvedTools.has(node.nodeId)) continue
    if (!nested || !group || isExpanded(group)) rows.push({ key: node.nodeId, node,
      // Native process rows share a compact rhythm. Replies and resources
      // keep their own spacing and original renderer.
      detail: "contextRecord" in node || Boolean(group) || (["reasoning", "update", "tool", "agent-report"].includes(node.renderer) && eligible(node)),
    })
  }
  const pinned = focusedRow ? [...pinnedKeys, focusedRow] : pinnedKeys
  const terminal = entry.runStatus ?? (entry.status === "error" ? "failed" : undefined)
  const explicitStatus = lastInRun && terminal && ["cancelled", "awaiting_human", "suspended"].includes(terminal)
  const retryGroups = React.useMemo(() => {
    const groups = modelAttempts ? modelRetryGroups(entry, modelAttempts) : []
    const loaded = new Set(groups)
    return [...groups, ...(retries ?? []).filter(group => !loaded.has(group))]
  }, [entry, modelAttempts, retries])
  const hasRetries = retryGroups.length > 0 && (!deferred || showGroups)
  const showStatus = !turnGroup && Boolean(explicitStatus) && !(terminal === "awaiting_human" && hasApprovalCard)
  const hasTurnHeading = requested.consolidated || showStatus
  const foldedPrefix = !showGroups && rows[0]?.key !== items[0]?.nodeId
  const followsTurnHeading = hasTurnHeading && !hasRetries && !foldedPrefix
  const hasLeadingContent = hasTurnHeading || hasRetries
  return <div ref={rootRef} className="text-sm"
    data-chat-process-mode={layout.consolidated ? entry.runStatus : "stages"}
    data-chat-process-expanded={turnGroup ? showGroups : undefined}
    data-chat-process-visible-count={rows.length}
    onFocusCapture={event => {
      const row = event.target.closest<HTMLElement>("[data-chat-row-key]")
      setFocusedRow(row?.getAttribute("data-chat-row-key") ?? null)
    }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedRow(null) }}>
    {turnGroup ? (
      <ChatProcessButton expanded={showGroups} disabled={locked} controls={controls}
        summary={entry.runStatus === "failed" ? "failed" : stopped ? (turnGroup.hasFailures ? "cancelledWithFailures" : "cancelled")
          : entry.approvalProcess ? "beforeApproval" : "completed"}
        duration={duration} onToggle={event => toggle(turnGroup, event.currentTarget, layout.groups)} />
    ) : !stopped && requested.consolidated && <ChatTurnSummary duration={duration} />}
    {showStatus && <div className="chat-turn-summary" data-chat-turn-state={terminal}>{t(`chat.turnState.${terminal}`)}</div>}
    {hasRetries && <div style={{ paddingBlockStart: hasTurnHeading ? TURN_SUMMARY_GAP : undefined }}>
      {retryGroups.map(attempts => <ModelAttempts key={JSON.stringify([attempts[0].epoch, attempts[0].request_id])} attempts={attempts} />)}
    </div>}
    <div id={controls}>
      <HistoryReadStatus read={index} />
      <HistoryReadStatus read={details} />
      <ChatRowWindow nested items={rows} getKey={rowKey} estimateSize={estimateRow} gap={PROCESS_ROW_GAP} pinnedKeys={pinned}
        onRevealKey={(stopped || deferred) && turnGroup && !showGroups ? key => {
          if (turnGroup.nodeIds.has(key)) reveal(turnGroup)
        } : undefined}>
        {(row, index) => {
          // Extra spacing stays in the measured row so its reading anchor
          // stays accurate when unfolding a virtualized group.
          const padding = index > 0 ? processRowGap(row, rows[index - 1]) - PROCESS_ROW_GAP
            : followsTurnHeading ? TURN_SUMMARY_GAP : hasLeadingContent ? processRowGap(row) : 0
          return (
            <div className="min-w-0" style={{ paddingBlockStart: padding }}
              data-chat-process-row={"group" in row ? "disclosure" : row.detail ? "detail" : "content"}>
              {"node" in row ? "contextRecord" in row.node ? <div data-chat-row-key={row.key}>
                <ContextRecordRow record={row.node.contextRecord} accessToken={accessToken} />
              </div> : children(row.node) : (
                <div data-chat-row-key={row.key} data-process-group={row.key}>
                  <ChatProcessButton expanded={isExpanded(row.group)} disabled={locked}
                    activities={row.group.activities} onToggle={event => toggle(row.group, event.currentTarget)} />
                </div>
              )}
            </div>
          )
        }}
      </ChatRowWindow>
    </div>
  </div>
}

import * as React from "react"
import { CircleAlertIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { ConversationModelAttempt } from "@/lib/api/api-client"
import type { AssistantEntry } from "../gateway-chat-types"
import type { WebNodeView } from "../web-node"
import { projectAssistantProcessItems, projectAssistantProcessLayout, type AssistantProcessGroup, type AssistantProcessItem } from "../model/assistant-process"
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
export function ChatProcessNodes({ entry, nodes, contextRecords, accessToken, eligible, forceOpen, duration, lastInRun, retries, pinnedKeys, activeNeedId, children }: {
  entry: AssistantEntry
  nodes: WebNodeView[]
  contextRecords?: readonly ContextRecord[]
  accessToken?: string | null
  eligible: (node: WebNodeView) => boolean
  forceOpen: boolean
  duration: string | null
  lastInRun: boolean
  retries?: readonly (readonly ConversationModelAttempt[])[]
  pinnedKeys: string[]
  activeNeedId?: string | null
  children: (node: WebNodeView) => React.ReactNode
}) {
  const { t } = useTranslation()
  const items = React.useMemo(() => projectAssistantProcessItems(entry, nodes, contextRecords), [entry, nodes, contextRecords])
  const requested = React.useMemo(() => projectAssistantProcessLayout(entry, items, eligible, activeNeedId), [entry, items, eligible, activeNeedId])
  const rootRef = React.useRef<HTMLDivElement>(null)
  const consolidate = useProcessConsolidation(requested.consolidated, rootRef)
  const layout = React.useMemo(() => requested.consolidated && !consolidate
    ? projectAssistantProcessLayout(entry, items, eligible, activeNeedId, false) : requested,
  [entry, items, eligible, activeNeedId, requested, consolidate])
  const { completedGroup } = layout
  const { isExpanded, toggle } = useChatProcessDisclosures(forceOpen)
  const showGroups = !completedGroup || isExpanded(completedGroup)
  const [focusedRow, setFocusedRow] = React.useState<string | null>(null)
  const controls = React.useId()
  const inserted = new Set<string>()
  const rows: Row[] = []
  for (const node of items) {
    const group = layout.membership.get(node.nodeId)
    if (group && !showGroups) continue
    if (group && !inserted.has(group.id)) {
      inserted.add(group.id)
      rows.push({ key: group.id, group })
    }
    if (!group || isExpanded(group)) rows.push({ key: node.nodeId, node,
      // Native process rows share a compact rhythm. Replies and resources
      // keep their own spacing and original renderer.
      detail: "contextRecord" in node || Boolean(group) || (["reasoning", "update", "tool", "agent-report"].includes(node.renderer) && eligible(node)),
    })
  }
  const pinned = focusedRow ? [...pinnedKeys, focusedRow] : pinnedKeys
  const terminal = entry.runStatus ?? (entry.status === "error" ? "failed" : undefined)
  const explicitStatus = lastInRun && terminal && ["failed", "cancelled", "awaiting_human", "suspended"].includes(terminal)
  const retryGroups = retries?.filter(attempts => attempts.length > 0) ?? []
  const hasRetries = retryGroups.length > 0
  const failedGroup = explicitStatus && terminal === "failed"
    ? retryGroups.findIndex(attempts => {
      const last = attempts[attempts.length - 1]
      return last.run_id === entry.runId && last.run_status === "failed" && last.run_epoch === last.epoch
    }) : -1
  const showStatus = Boolean(explicitStatus && (terminal !== "failed" || failedGroup < 0))
  const hasTurnHeading = requested.consolidated || showStatus
  const foldedPrefix = !showGroups && rows[0]?.key !== items[0]?.nodeId
  const followsTurnHeading = hasTurnHeading && !hasRetries && !foldedPrefix
  const hasLeadingContent = hasTurnHeading || hasRetries
  return <div ref={rootRef} className="text-sm"
    data-chat-process-mode={layout.consolidated ? "completed" : "stages"}
    data-chat-process-expanded={completedGroup ? showGroups : undefined}
    onFocusCapture={event => {
      const row = event.target.closest<HTMLElement>("[data-chat-row-key]")
      setFocusedRow(row?.getAttribute("data-chat-row-key") ?? null)
    }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedRow(null) }}>
    {completedGroup ? (
      <ChatProcessButton expanded={showGroups} disabled={forceOpen} completed controls={controls}
        duration={duration} onToggle={event => toggle(completedGroup, event.currentTarget, layout.groups)} />
    ) : requested.consolidated && <ChatTurnSummary duration={duration} />}
    {showStatus && (terminal === "failed"
      ? <span className="inline-flex text-destructive" role="img" aria-label={t("chat.turnState.failed")}
        title={t("chat.turnState.failed")} data-chat-turn-state="failed"><CircleAlertIcon className="size-4" aria-hidden="true" /></span>
      : <div className="chat-turn-summary" data-chat-turn-state={terminal}>{t(`chat.turnState.${terminal}`)}</div>)}
    {hasRetries && <div style={{ paddingBlockStart: hasTurnHeading ? TURN_SUMMARY_GAP : undefined }}>
      {retryGroups.map(attempts => <ModelAttempts key={attempts[0].request_id} attempts={attempts} />)}
    </div>}
    <div id={controls}>
      <ChatRowWindow nested items={rows} getKey={rowKey} estimateSize={estimateRow} gap={PROCESS_ROW_GAP} pinnedKeys={pinned}>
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
                  <ChatProcessButton expanded={isExpanded(row.group)} disabled={forceOpen} completed={false}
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

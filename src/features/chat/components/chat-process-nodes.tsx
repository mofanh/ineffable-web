import * as React from "react"
import { useTranslation } from "react-i18next"
import type { ConversationModelAttempt } from "@/lib/api/api-client"
import type { AssistantEntry } from "../gateway-chat-types"
import type { WebNodeView } from "../web-node"
import { canAutoCollapseAssistantProcess, projectAssistantProcessLayout, type AssistantProcessGroup } from "../model/assistant-process"
import { ChatProcessButton, ChatTurnSummary, useChatProcessDisclosures, useProcessConsolidation } from "./chat-process"
import { ChatRowWindow } from "./chat-row-window"
import { ModelAttempts } from "./model-attempts"

type Row = { key: string; node: WebNodeView; branch: boolean } | { key: string; group: AssistantProcessGroup }
const rowKey = (row: Row) => row.key
const estimateRow = (row: Row) => "group" in row ? 32 : 120

/** One ordered window for nodes and their disclosure controls. Expanding keeps
 * original node identity/order and never remounts a second renderer hierarchy. */
export function ChatProcessNodes({ entry, nodes, eligible, forceOpen, duration, lastInRun, retries, pinnedKeys, activeNeedId, children }: {
  entry: AssistantEntry
  nodes: WebNodeView[]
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
  const requested = React.useMemo(() => projectAssistantProcessLayout(entry, nodes, eligible, activeNeedId), [entry, nodes, eligible, activeNeedId])
  const rootRef = React.useRef<HTMLDivElement>(null)
  const consolidate = useProcessConsolidation(requested.consolidated, rootRef)
  const layout = React.useMemo(() => requested.consolidated && !consolidate
    ? projectAssistantProcessLayout(entry, nodes, eligible, activeNeedId, false) : requested,
  [entry, nodes, eligible, activeNeedId, requested, consolidate])
  const { isExpanded, toggle } = useChatProcessDisclosures(layout.groups, forceOpen, rootRef)
  const [focusedRow, setFocusedRow] = React.useState<string | null>(null)
  const controls = React.useId()
  const inserted = new Set<string>()
  const rows: Row[] = []
  for (const node of nodes) {
    const group = layout.membership.get(node.nodeId)
    if (group && !inserted.has(group.id)) {
      inserted.add(group.id)
      rows.push({ key: group.id, group })
    }
    if (!group || isExpanded(group)) rows.push({ key: node.nodeId, node,
      // Only native process rows join the rail. Artifacts, plugins and final
      // answers retain their full-width content seat and original renderer.
      branch: Boolean(group) || (["reasoning", "update", "tool", "agent-report"].includes(node.renderer) && eligible(node)),
    })
  }
  const pinned = focusedRow ? [...pinnedKeys, focusedRow] : pinnedKeys
  const terminal = entry.runStatus ?? (entry.status === "error" ? "failed" : undefined)
  const explicitStatus = lastInRun && terminal && ["failed", "cancelled", "awaiting_human", "suspended"].includes(terminal)
  return <div ref={rootRef} className="text-sm"
    data-chat-process-mode={layout.consolidated ? "completed" : "stages"}
    data-chat-process-expanded={layout.groups.length ? layout.groups.some(isExpanded) : undefined}
    onFocusCapture={event => {
      const row = event.target.closest<HTMLElement>("[data-chat-row-key]")
      setFocusedRow(row?.getAttribute("data-chat-row-key") ?? null)
    }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedRow(null) }}>
    {(!layout.consolidated || layout.groups.length === 0) &&
      canAutoCollapseAssistantProcess(entry) && <ChatTurnSummary duration={duration} />}
    {explicitStatus && <div className="chat-turn-summary" data-chat-turn-state={terminal}>
      {t(`chat.turnState.${terminal}`)}
    </div>}
    {retries?.map(attempts => <ModelAttempts key={attempts[0]?.request_id} attempts={attempts} />)}
    <div id={controls}>
      <ChatRowWindow nested items={rows} getKey={rowKey} estimateSize={estimateRow} gap={4} pinnedKeys={pinned}>
        {(row, index) => {
          const previous = rows[index - 1]
          const next = rows[index + 1]
          const branch = "node" in row && row.branch
          const before = Boolean(previous && ("group" in previous || previous.branch))
          const after = Boolean(next && "node" in next && next.branch)
          // DSH ChatView density: process 4px, response 12px, disclosure 16px.
          // Keep extra clearance inside the measured row, not in unmeasured
          // margins or a second layout/window owner.
          const clearance = !previous ? 4 : "group" in row || "group" in previous ? 16
            : branch && previous.branch ? 4 : 12
          return (
            <div className="chat-process-tree-row"
              style={{ "--chat-flow-leading": `${clearance - 4}px` } as React.CSSProperties}
              data-chat-tree-role={"group" in row ? "process" : branch
                ? ["text", "update"].includes(row.node.renderer) ? "prose" : "branch"
                : "content"}
              data-tree-before={before} data-tree-after={after}>
              {"node" in row ? children(row.node) : (
                <div data-chat-row-key={row.key} data-process-group={row.key}>
                  <ChatProcessButton expanded={isExpanded(row.group)} disabled={forceOpen} completed={layout.consolidated} controls={controls}
                    duration={layout.consolidated ? duration : null} onToggle={event => toggle(row.group, event.currentTarget)} />
                </div>
              )}
            </div>
          )
        }}
      </ChatRowWindow>
    </div>
  </div>
}

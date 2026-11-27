import { createAssistantEntry, findAssistantEntryIdForRun } from "../src/features/chat/model/chat-history"
import { bindAssistantToHumanBoundary } from "../src/features/chat/model/human-input-timeline"
import { applyTextDeltaToPane } from "../src/features/chat/chat-pane-state"
import * as React from "react"
import type { ChatEntry } from "../src/features/chat/gateway-chat-types"
import { TooltipProvider } from "../src/components/ui/tooltip"
import { createRoot } from "react-dom/client"

import { WebNodeList } from "../src/features/chat/components/agent-pane"
import { ChatMessageList } from "../src/features/chat/components/chat-message-list"
import { ChatScrollBody } from "../src/features/chat/components/chat-scroll-body"
import { ConversationHeading } from "../src/app/dsh/conversation-header"
import { ConversationTabs } from "../src/features/chat/components/conversation-tabs"
import { reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation"
import "../src/index.css"
import "../src/app/dsh/conversation-chrome.css"
import { renameConversation } from "../src/lib/api/api-client"

const pane = {
  blockOrder: Array.from({ length: 1_000 }, (_, index) => `row-${index}`),
  blocks: Object.fromEntries(
    Array.from({ length: 1_000 }, (_, index) => [
      `row-${index}`,
      {
        id: `row-${index}`,
        type: "text",
        content: Array.from(
          { length: (index % 7) + 1 },
          (_, line) => `row ${index} line ${line}`
        ).join("\n"),
      },
    ])
  ),
  tools: {},
  activeThinkBlockId: null,
  activeThinkMode: null,
  pendingTagBuffer: "",
  receivedTextDelta: false,
}

const terminalRunId = "terminal-layout-run"
const terminalPane = {
  blockOrder: ["terminal-reasoning", "terminal-tool", "terminal-text"],
  blocks: {
    "terminal-reasoning": {
      id: "terminal-reasoning",
      type: "think" as const,
      content: "checking the directory",
      open: false,
    },
    "terminal-tool": {
      id: "terminal-tool",
      type: "tool" as const,
      toolId: "terminal-tool-call",
    },
    "terminal-text": {
      id: "terminal-text",
      type: "text" as const,
      content: "final answer",
    },
  },
  tools: {
    "terminal-tool-call": {
      id: "terminal-tool-call",
      name: "read_file",
      input: "{}",
      output: "ok",
      status: "succeeded" as const,
    },
  },
  activeThinkBlockId: null,
  activeThinkMode: null,
  pendingTagBuffer: "",
  receivedTextDelta: true,
}

declare global {
  interface Window {
    chatVirtualizationFixture: {
      scrollTo: (offset: number) => Promise<void>
      prepend: () => Promise<void>
      visibleAnchor: () => { key: string; top: number } | null
      materializedRows: () => number
      hasAbsoluteRows: () => boolean
      settleTerminal: () => Promise<void>
      guidedInput: (phase: "waiting" | "accepted" | "refresh" | "downgrade" | "multiple" | "multiple-refresh") => Promise<void>
      inputQueue: (phase: "queued" | "cached" | "consuming" | "hydrate" | "downgrade" | "missing-progress" | "stale-page") => Promise<void>
      terminalLayout: () => Array<{ role: string; top: number; bottom: number }>
    }
  }
}

function afterLayout() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

function Fixture() {
  const [conversationTitle, setConversationTitle] = React.useState("Conversation history")
  const [headerTarget, setHeaderTarget] = React.useState<HTMLDivElement | null>(null)
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const terminalViewportRef = React.useRef<HTMLDivElement | null>(null)
  const pendingPrependRef = React.useRef<{
    scrollHeight: number
    scrollTop: number
    resolve: () => void
  } | null>(null)
  const [prependEpoch, setPrependEpoch] = React.useState(0)
  const [terminalEntries, setTerminalEntries] = React.useState<ChatEntry[]>(() => [
    {
      id: "message:terminal-trigger",
      role: "user" as const,
      content: "查看当前目录",
      timelineUnitId: "message:terminal-trigger",
    },
    {
      id: "assistant-terminal-live",
      role: "assistant" as const,
      runId: terminalRunId,
      status: "streaming" as const,
      pane: terminalPane,
      subagentOrder: [],
      subagents: {},
    },
  ])

  React.useLayoutEffect(() => {
    const viewport = viewportRef.current
    const pending = pendingPrependRef.current
    if (!viewport || !pending) return
    viewport.scrollTop =
      pending.scrollTop + Math.max(0, viewport.scrollHeight - pending.scrollHeight)
    pendingPrependRef.current = null
    void afterLayout().then(pending.resolve)
  }, [prependEpoch])

  React.useEffect(() => {
    window.chatVirtualizationFixture = {
      async scrollTo(offset) {
        const viewport = viewportRef.current
        if (!viewport) return
        viewport.scrollTop = offset
        viewport.dispatchEvent(new Event("scroll"))
        await afterLayout()
      },
      prepend() {
        const viewport = viewportRef.current
        if (!viewport) return Promise.resolve()
        return new Promise<void>((resolve) => {
          pendingPrependRef.current = {
            scrollHeight: viewport.scrollHeight,
            scrollTop: viewport.scrollTop,
            resolve,
          }
          setPrependEpoch((current) => current + 1)
        })
      },
      visibleAnchor() {
        const viewport = viewportRef.current
        if (!viewport) return null
        const viewportRect = viewport.getBoundingClientRect()
        const row = Array.from(
          viewport.querySelectorAll<HTMLElement>("[data-web-node-row]")
        )
          .filter((candidate) => {
            const rect = candidate.getBoundingClientRect()
            return rect.bottom > viewportRect.top && rect.top < viewportRect.bottom
          })
          .sort(
            (left, right) =>
              left.getBoundingClientRect().top - right.getBoundingClientRect().top
          )[0]
        return row
          ? {
              key: row.dataset.chatRowKey ?? "",
              top: row.getBoundingClientRect().top - viewportRect.top,
            }
          : null
      },
      materializedRows() {
        return (
          viewportRef.current?.querySelectorAll(
            "[data-web-node-row]"
          ).length ?? 0
        )
      },
      hasAbsoluteRows() {
        return Array.from(
          viewportRef.current?.querySelectorAll<HTMLElement>("[data-web-node-row]") ?? []
        ).some((row) => window.getComputedStyle(row).position === "absolute")
      },
      async guidedInput(phase) {
        const runId = "guided-browser-run"
        const progress = { message_id: "guide", message_seq: 2, conversation_id: "c", kind: "guided", phase: "received" as const, run_id: runId, run_state: "streaming", execution_epoch: 1, run_version: 1 }
        const before = createAssistantEntry("streaming", runId)
        before.pane = applyTextDeltaToPane(before.pane, "原输入的回答")
        const waiting: ChatEntry[] = [
          { id: "message:initial", role: "user", content: "原输入", timelineSeq: 1 }, before,
          { id: "message:guide", timelineUnitId: "message:guide", role: "user", content: "引导输入", timelineSeq: 2, inputProgress: progress },
        ]
        if (phase.startsWith("multiple")) waiting.push({ id:"message:guide-C", role:"user", content:"尚未读取的C", timelineSeq:3, inputProgress:{...progress,message_id:"guide-C",message_seq:3} })
        if (phase === "waiting") setTerminalEntries(waiting)
        else if (phase === "downgrade") setTerminalEntries(reduceConversationTimeline(waiting, { type: "input-progress", progress: { ...progress, kind: "pre_input", phase: "queued" } }))
        else {
          before.status = "done"
          before.timelineUnitId = `run:${runId}:anchor:2`
          before.timelineSeq = 2
          const accepted = reduceConversationTimeline(waiting, { type: "input-progress", progress: { ...progress, phase: "accepted" } })
          if (findAssistantEntryIdForRun(accepted, runId)) throw new Error("selected old answer")
          const next = bindAssistantToHumanBoundary(createAssistantEntry("streaming", runId), accepted)
          next.pane = applyTextDeltaToPane(next.pane, "引导输入的回答")
          const entries = reduceConversationTimeline(accepted, { type: "assistant-entry", entry: next })
          setTerminalEntries(phase.endsWith("refresh") ? reduceConversationTimeline([], { type: "hydrate", entries: entries.map((entry) => entry.role === "assistant" ? { ...entry, status: "done", canonicalMessageSeqEnd: entry === next ? 4 : 3 } : entry) }) : entries)
        }
        await afterLayout()
      },
      async inputQueue(phase) {
        const inputs: ChatEntry[] = ["a", "b"].map((id) => ({
          id: `message:${id}`, timelineUnitId: `message:${id}`, role: "user", content: "继续",
          inputProgress: { message_id: id, conversation_id: "c", kind: "pre_input", phase: "queued", run_id: "r", run_state: "streaming", execution_epoch: 1, run_version: 1 },
        }))
        if (["downgrade", "missing-progress", "stale-page"].includes(phase)) {
          const old = inputs.map((entry) => entry.role === "user" ? { ...entry, inputProgress: phase === "missing-progress" ? undefined : { ...entry.inputProgress!, kind: "guided", phase: "received" as const } } : entry)
          const pending = [{ messageId: "a", runId: "r" }, { messageId: "b", runId: "r" }]
          setTerminalEntries(phase === "stale-page"
            ? reduceConversationTimeline([], { type: "canonical-patch", entries: old }, pending)
            : reduceConversationTimeline(old, { type: "pending-inputs", inputs: pending }))
          await afterLayout()
          return
        }
        if (phase === "consuming" && inputs[0].role === "user") {
          inputs[0].inputProgress = { ...inputs[0].inputProgress!, phase: "received", run_id: "successor" }
        }
        setTerminalEntries((current) => reduceConversationTimeline(
          phase === "cached" ? inputs : current,
          { type: phase === "hydrate" ? "hydrate" : "canonical-patch", entries: phase === "cached" ? [] : inputs }
        ))
        await afterLayout()
      },
      async settleTerminal() {
        setTerminalEntries((current) =>
          reduceConversationTimeline(current, {
            type: "canonical-patch",
            handoff: { runId: terminalRunId, messageSeqEnd: 3 },
            // Deliberately reversed: protocol ordering must win over array order.
            entries: [
              {
                id: `run:${terminalRunId}:anchor:2`,
                role: "assistant",
                runId: terminalRunId,
                status: "done",
                pane: terminalPane,
                subagentOrder: [],
                subagents: {},
                timelineSeq: 2,
                timelineUnitId: `run:${terminalRunId}:anchor:2`,
                canonicalMessageSeqEnd: 3,
              },
              {
                id: "message:terminal-trigger",
                role: "user",
                content: "查看当前目录",
                timelineSeq: 1,
                timelineUnitId: "message:terminal-trigger",
              },
            ],
          })
        )
        await afterLayout()
      },
      terminalLayout() {
        return Array.from(
          document.querySelectorAll<HTMLElement>(
            "[data-terminal-chat] [data-chat-entry-role]"
          )
        ).map((entry) => {
          const rect = entry.getBoundingClientRect()
          return {
            role: entry.dataset.chatEntryRole ?? "",
            top: rect.top,
            bottom: rect.bottom,
          }
        })
      },
    }
  }, [])

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
      <div
        ref={viewportRef}
        data-chat-scroll-region
        style={{ height: 600, overflowY: "auto", padding: 8 }}
      >
        <div data-chat-scroll-content>
          <div style={{ height: prependEpoch * 700 }} />
          <WebNodeList pane={pane} />
        </div>
      </div>
      <div data-terminal-chat className="relative flex flex-col" style={{ height: 600 }}>
        <div data-terminal-header className="shrink-0">
          <header className="conversation-header">
            <div ref={setHeaderTarget} className="flex min-w-0 flex-1 items-center gap-1" />
          </header>
          <ConversationTabs active="chat" select={() => {}} />
        </div>
        <ConversationHeading target={headerTarget} conversationId="fixture" title={conversationTitle}
          rename={async (conversationId, title) => {
            const saved = await renameConversation("fixture-token", conversationId, title)
            setConversationTitle(saved.title)
          }}
        />
        <div className="chat-conversation flex h-full min-h-0 flex-1 flex-col">
      <ChatScrollBody empty={false} composer={null} scrollViewportRef={terminalViewportRef}
        hasOlderEntries={false} isLoadingOlderEntries={false} olderEntriesError={null}
        showScrollToBottom={false} onViewportScroll={() => {}} onViewportScrollIntent={() => {}}
        onLoadOlderConversationMessagesPage={() => {}} onScrollToBottomClick={() => {}}
        onStreamingContentProgress={() => {}}>
        <ChatMessageList
          entries={terminalEntries}
          hasOlderEntries={false}
          isLoadingOlderEntries={false}
          olderEntriesError={null}
          isAwaitingResponse={false}
          isLoadingInitial={false}
          onStreamingContentProgress={() => {}}
          onApproveApproval={() => {}}
          onRejectApproval={() => {}}
          activeHumanRunId={null}
          onSubmitUserInput={async () => {}}
        />
      </ChatScrollBody>
    </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<TooltipProvider><Fixture /></TooltipProvider>)

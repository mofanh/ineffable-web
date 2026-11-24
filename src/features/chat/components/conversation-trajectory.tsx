import { useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { chatEntryIdentity, type ChatEntry } from "../gateway-chat-types"
import type { ToolCallView } from "../chat-pane-state"
import { RunObservationContent } from "./run-observation-panel"

function ToolStep({ tool }: {tool: ToolCallView}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  return <details className="min-w-0 border-l pl-3" onToggle={event => setExpanded(event.currentTarget.open)} data-tool-call-id={tool.protocolId || tool.id}>
    <summary className="cursor-pointer text-sm">{tool.name} <span className="text-xs text-muted-foreground">{tool.settlementStatus || tool.status}</span></summary>
    {expanded && <div className="space-y-1 py-2 text-xs"><strong>{t("workbench.arguments")}</strong><pre className="max-h-64 overflow-auto whitespace-pre-wrap">{tool.input}</pre>
      <strong>{t("workbench.result")}</strong><pre className="max-h-64 overflow-auto whitespace-pre-wrap">{tool.output}</pre></div>}
  </details>
}

export function ConversationTrajectory({ entries, hasOlder, loadOlder, loading, accessToken, conversation, selectedRun, focus, selectRun, inspect, returnTo }: {
  entries: ChatEntry[]; hasOlder: boolean; loadOlder(): void; loading: boolean; accessToken: string | null; conversation: string | null
  focus?: string; selectedRun?: string; selectRun(id?: string): void; inspect: boolean; returnTo(key: string): void
}) {
  const { t } = useTranslation()
  const root = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (focus) root.current?.querySelector<HTMLElement>('[data-entry="' + CSS.escape(focus) + '"]')?.scrollIntoView({block:"nearest"}) }, [focus, entries])
  return <section ref={root} data-slot="conversation-trajectory" className="min-h-0 flex-1 overflow-auto px-4 py-3">
    {hasOlder && <Button variant="ghost" disabled={loading} onClick={loadOlder}>{t("common.loadMore")}</Button>}
    {!entries.length && <p className="py-4 text-sm text-muted-foreground">{t("workbench.noTrajectory")}</p>}
    <ol className="mx-auto max-w-4xl space-y-3">{entries.map(entry => {
      const key = chatEntryIdentity(entry)
      if (entry.role !== "assistant") return <li key={key} className="truncate text-sm"><button className="text-left hover:underline" onClick={() => returnTo(key)}>{entry.role === "user" ? entry.content : entry.role === "approval" ? t("workbench.approval") : entry.content}</button></li>
      const steps = entry.pane.blockOrder.map(id => entry.pane.blocks[id]).filter(Boolean)
      return <li key={key} data-entry={key} data-run={entry.runId} className="space-y-1.5 border-t py-3">
        <header className="flex flex-wrap items-center gap-2"><button className="text-sm font-medium hover:underline" onClick={() => returnTo(key)}>{t("workbench.assistantTurn")}</button>
          <span className="text-xs text-muted-foreground">{entry.runStatus || entry.status}</span>
          {inspect && entry.runId && <Button size="sm" variant="ghost" onClick={() => selectRun(selectedRun === entry.runId ? undefined : entry.runId!)}>{t("workbench.modelObservation")}</Button>}
        </header>
        {steps.map(block => block.type === "tool" && entry.pane.tools[block.toolId] ? <ToolStep key={block.id} tool={entry.pane.tools[block.toolId]} />
          : block.type === "think" ? <details key={block.id}><summary className="cursor-pointer text-sm">{t("workbench.reasoning")}</summary><p className="whitespace-pre-wrap text-sm">{block.content}</p></details>
            : block.type === "text" || block.type === "update" ? <p key={block.id} className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{block.content}</p> : null)}
      </li>
    })}</ol>
    {inspect && selectedRun && accessToken && conversation && <section className="mx-auto max-w-4xl" data-slot="trajectory-model"><RunObservationContent key={conversation + selectedRun} accessToken={accessToken} conversationId={conversation} runId={selectedRun} /></section>}
  </section>
}

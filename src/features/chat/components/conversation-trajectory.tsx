import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TrajectoryOverview, type TimelineRange, type TrajectoryCell } from "@/app/dsh/trajectory-overview.js"
import { chatEntryIdentity, type ChatEntry } from "../gateway-chat-types"
import { ToolCallCard, WebNodeList } from "./agent-pane"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { createEmptyAgentPane, type ToolCallView } from "../chat-pane-state"
import { RunObservationContent } from "./run-observation-panel"

const emptyPane = createEmptyAgentPane()
function FrozenSettings({token, conversation, run}:{token:string; conversation:string; run:string}) {
  const [open,setOpen] = useState(false)
  const { t } = useTranslation()
  const query = useApiResource({enabled:open, cacheKey:["run-child-settings",conversation,run], load:useCallback(() =>
    requestApiJson<{subagent:{max_concurrency:number; revision:number}|null}>("/gateway/v1/plugins/builtins?"+new URLSearchParams({conversation_id:conversation,run_id:run}),{accessToken:token}), [token,conversation,run]) })
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="text-xs"><summary>{t("workbench.runSettings")}</summary>
    {open && (query.error ? query.error.message : !query.data ? t("common.loading") : query.data.subagent ? t("workbench.frozenLimit",{limit:query.data.subagent.max_concurrency,revision:query.data.subagent.revision}) : t("common.noData"))}</details>
}
function ToolStep({ tool }: { tool: ToolCallView }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  return <details className="min-w-0 border-l pl-3" onToggle={event => setExpanded(event.currentTarget.open)} data-tool-call-id={tool.protocolId || tool.id}>
    <summary className="cursor-pointer text-sm">{tool.name} <span className="text-xs text-muted-foreground">{tool.settlementStatus || tool.status}</span></summary>
    {expanded && <div className="space-y-1 py-2 text-xs"><ToolCallCard tool={tool} canRespondToUserInput={false} /><strong>{t("workbench.arguments")}</strong><pre className="max-h-64 overflow-auto whitespace-pre-wrap">{tool.input}</pre>
      <strong>{t("workbench.result")}</strong><pre className="max-h-64 overflow-auto whitespace-pre-wrap">{tool.output}</pre></div>}
  </details>
}
type Target = { row: string; call?: string }
function reveal(root: HTMLElement | null, { row, call }: Target) {
  const entry = root?.querySelector<HTMLElement>('[data-entry="'+CSS.escape(row)+'"]')
  if (!entry) return
  const folds = entry.querySelector("details")
  if (folds) folds.open = true
  const tool = call && entry.querySelector<HTMLDetailsElement>('[data-tool-call-id="'+CSS.escape(call)+'"]')
  if (tool) tool.open = true
  ;(tool || entry).scrollIntoView({ block: "nearest" })
}
function summary(entry: ChatEntry) {
  return entry.role === "assistant" ? (entry.pane.blockOrder.map(id=>entry.pane.blocks[id]).find(b=>b?.type==="text")?.content || entry.runStatus || entry.status)
    : entry.role === "approval" ? entry.action : entry.content
}

export function ConversationTrajectory({ entries, hasOlder, loadOlder, loading, accessToken, conversation, selectedRun, focus, selectRun, inspect, returnTo }: {
  entries: ChatEntry[]; hasOlder: boolean; loadOlder(): void; loading: boolean; accessToken: string | null; conversation: string | null
  focus?: Target; selectedRun?: string; selectRun(id?: string): void; inspect: boolean; returnTo(key: string): void
}) {
  const { t, i18n } = useTranslation()
  const root = useRef<HTMLElement>(null)
  const [query, setQuery] = useState("")
  const [duration, setDuration] = useState(false)
  const [range, setRange] = useState<TimelineRange | null>(null)
  const model = useMemo(() => {
    const targets: Target[] = []
    let turn = 0
    const timed = new Set<string>()
    const turns = entries.map(entry => {
      const row = chatEntryIdentity(entry), assistant = entry.role === "assistant" ? entry : null
      if (entry.role === "user") turn++
      const recordTime = assistant?.runId && !timed.has(assistant.runId)
      if(recordTime) timed.add(assistant!.runId!)
      const startedAt = recordTime && assistant?.runStartedAt ? Date.parse(assistant.runStartedAt) : NaN
      const cells: TrajectoryCell[] = [{ index: targets.length, kind: assistant ? "message" : entry.role === "user" ? "user" : "system",
        text: summary(entry).slice(0,180), startedAt: Number.isFinite(startedAt) ? startedAt : undefined,
        timeSeconds: recordTime && assistant?.runDurationMs != null ? assistant.runDurationMs / 1000 : null }]
      targets.push({ row })
      if (assistant) for (const id of assistant.pane.blockOrder) {
        const block = assistant.pane.blocks[id]
        const tool = block?.type === "tool" && assistant.pane.tools[block.toolId]
        if (!tool) continue
        cells.push({ index: targets.length, kind: "tool", text: tool.name, timeSeconds: null, isError: tool.status === "failed" })
        targets.push({ row, call: tool.protocolId || tool.id })
      }
      return { turn: !hasOlder && entry.role==="user" ? turn : null, groups: [{ cells }] }
    })
    return { turns, targets }
  }, [entries, hasOlder])
  const term = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (!term) return null
    const found = new Set<string>()
    for (const entry of entries) {
      const text = entry.role === "assistant" ? [entry.runStatus, ...entry.pane.blockOrder.map(id => {
        const b=entry.pane.blocks[id]
        if (b?.type==="tool") { const tool=entry.pane.tools[b.toolId]; return tool && [tool.name,tool.protocolId,tool.input,tool.output].join(" ") }
        return b && "content" in b ? b.content : ""
      })].join(" ") : summary(entry)
      if (text.toLowerCase().includes(term)) found.add(chatEntryIdentity(entry))
    }
    return found
  }, [entries,term])
  useLayoutEffect(() => { if(focus) reveal(root.current,focus) }, [focus])
  const select = (index:number) => { const target=model.targets[index]; if(target){ if(matches && !matches.has(target.row))setQuery(""); requestAnimationFrame(()=>reveal(root.current,target)) } }
  const hits = matches ? new Set(model.targets.flatMap((x,i)=>matches.has(x.row)?[i]:[])) : null
  return <section ref={root} data-slot="conversation-trajectory" className="min-h-0 flex-1 overflow-auto px-4 py-3">
    <div className="mx-auto max-w-4xl space-y-2"><Input type="search" aria-label={t("workbench.searchTrace")} placeholder={t("workbench.searchTrace")} value={query} onChange={e=>setQuery(e.target.value)} />
      <label className="inline-flex items-center gap-2 text-xs"><input type="checkbox" checked={duration} onChange={e=>{setDuration(e.target.checked);setRange(null)}}/>{t("workbench.recordedDuration")}</label>
      <TrajectoryOverview turns={model.turns} language={i18n.language} mode={duration?"duration":"sequence"} range={range} onRangeChange={setRange} onRecordSelect={select} onRecordFocus={select} searchMatchIndexes={hits} /></div>
    {hasOlder && <Button variant="ghost" disabled={loading} onClick={loadOlder}>{t("common.loadMore")}</Button>}
    {(!entries.length || matches?.size===0) && <p className="py-4 text-sm text-muted-foreground">{t(matches?"workbench.noTraceMatch":"workbench.noTrajectory")}</p>}
    <ol className="mx-auto max-w-4xl space-y-3">{entries.map(entry => {
      const key = chatEntryIdentity(entry)
      if(matches && !matches.has(key))return null
      if (entry.role !== "assistant") return <li key={key} data-entry={key} className="truncate text-sm"><button className="text-left hover:underline" onClick={() => returnTo(key)}>{summary(entry)}</button></li>
      const steps = entry.pane.blockOrder.map(id => entry.pane.blocks[id]).filter(Boolean)
      return <li key={key} data-entry={key} data-run={entry.runId} className="space-y-1.5 border-t py-3">
        <details open><summary className="cursor-pointer text-sm font-medium">{t("workbench.assistantTurn")} · {entry.runStatus || entry.status} {entry.runDurationMs!=null && <small>{Math.round(entry.runDurationMs)} ms</small>}</summary>
        {steps.map(block => block.type === "tool" && entry.pane.tools[block.toolId] ? <ToolStep key={block.id} tool={entry.pane.tools[block.toolId]} />
          : block.type === "think" ? <details key={block.id}><summary className="cursor-pointer text-sm">{t("workbench.reasoning")}</summary><p className="whitespace-pre-wrap text-sm">{block.content}</p></details>
            : block.type === "text" || block.type === "update" ? <p key={block.id} className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{block.content}</p> : null)}</details>
        {entry.subagentOrder.length>0 && <WebNodeList pane={emptyPane} accessToken={accessToken} subagentOrder={entry.subagentOrder} subagents={entry.subagents} />}
        {accessToken && conversation && entry.runId && <FrozenSettings token={accessToken} conversation={conversation} run={entry.runId}/>}
        <Button size="sm" variant="ghost" onClick={()=>returnTo(key)}>{t("workbench.dialogue")}</Button>
        {inspect && entry.runId && <Button size="sm" variant="ghost" onClick={() => selectRun(selectedRun===entry.runId ? undefined : entry.runId!)}>{t("workbench.modelObservation")}</Button>}
      </li>
    })}</ol>
    {inspect && selectedRun && accessToken && conversation && <section className="mx-auto max-w-4xl" data-slot="trajectory-model"><RunObservationContent key={conversation + selectedRun} accessToken={accessToken} conversationId={conversation} runId={selectedRun} /></section>}
  </section>
}

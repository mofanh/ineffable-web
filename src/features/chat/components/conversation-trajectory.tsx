import { useCallback, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { TrajectoryLedger } from "@/app/dsh/trajectory-ledger"
import { trajectoryTurns, type TraceRecord } from "../model/trajectory-records"
import { contextProcessOwner, contextRecordEntry } from "../model/context-records"
import { chatEntryIdentity, type ChatEntry } from "../gateway-chat-types"
import { processRanges, withProcessRows } from "../model/history-process"
import { HistoryReadStatus, useHistoryRows } from "./use-history-rows"
import { WebNodeList } from "./agent-pane"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { createEmptyAgentPane } from "../chat-pane-state"
import { RunObservationContent } from "./run-observation-panel"
import { ModelAttempts } from "./model-attempts"
import type { useRunObservationAccess } from "../use-run-observation-access"
import { TrajectoryContextDetail } from "./trajectory-context-detail"
import { ContextRecordRow } from "./context-record-row"
import { RunNodeDetails } from "./run-node-details"
import { unrepresentedModelAttempts, type ModelAttemptsByStep } from "../model/conversation-model-measurements"

const emptyPane = createEmptyAgentPane()
function FrozenSettings({token, conversation, run}:{token:string; conversation:string; run:string}) {
  const [open,setOpen] = useState(false)
  const { t } = useTranslation()
  const query = useApiResource({enabled:open, cacheKey:["run-child-settings",conversation,run], load:useCallback(() =>
    requestApiJson<{subagent:{max_concurrency:number; revision:number}|null}>("/gateway/v1/plugins/builtins?"+new URLSearchParams({conversation_id:conversation,run_id:run}),{accessToken:token}), [token,conversation,run]) })
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="text-xs"><summary>{t("workbench.runSettings")}</summary>
    {open && (query.error ? query.error.message : !query.data ? t("common.loading") : query.data.subagent ? t("workbench.frozenLimit",{limit:query.data.subagent.max_concurrency,revision:query.data.subagent.revision}) : t("common.noData"))}</details>
}

type Props = {
  entries: ChatEntry[]; hasOlder: boolean; loadOlder(): boolean | Promise<boolean>; loading: boolean; initialLoading: boolean
  accessToken: string | null; conversation: string | null; selectedRun?: string; inspection: ReturnType<typeof useRunObservationAccess>
  focus?: { row: string; call?: string }; selectRun(run?: string): void; returnTo(key: string, revealProcess?: boolean): void
  attempts: ModelAttemptsByStep
  interactingRows: ReadonlyMap<string, string>
}

export function ConversationTrajectory({ entries: source, hasOlder, loadOlder, loading, initialLoading, accessToken, conversation, selectedRun, focus, selectRun, inspection, returnTo, attempts, interactingRows }: Props) {
  const { t, i18n } = useTranslation()
  const [selection, setSelection] = useState<TraceRecord | null>(null)
  const [nodeRun, setNodeRun] = useState<string | null>(null)
  const index = useHistoryRows(accessToken, source.flatMap(entry => processRanges(entry)))
  const indexed = useMemo(() => source.map(entry => entry.role === "assistant"
    ? withProcessRows(entry, index.rows) : entry), [source, index.rows])
  const target = selection?.nodeId && indexed.find(entry => chatEntryIdentity(entry) === selection.row)
  const detail = useHistoryRows(accessToken, target && selection?.nodeId
    ? processRanges(target, new Set([selection.nodeId])) : [])
  const entries = useMemo(() => indexed.map(entry => entry === target && entry.role === "assistant"
    ? withProcessRows(entry, detail.rows) : entry), [indexed, target, detail.rows])
  const unrepresented = useMemo(() => unrepresentedModelAttempts(entries, attempts), [entries, attempts])
  const turns = useMemo(() => trajectoryTurns(entries, n => t("workbench.trajectoryStep", { n }), status =>
    status === "incomplete_arguments" ? t("chat.agent.incompleteArguments") : t(`trajectory.statuses.${status}`, { defaultValue: status }), attempts, unrepresented,
    record => t(record.kind === "injection" ? "chat.contextRecords.injected" : record.data.changed === false ? "chat.contextRecords.noChange" : "chat.contextRecords.compacted"),
    interactingRows), [entries, t, attempts, unrepresented, interactingRows])
  const rows = useMemo(() => {
    const rows = new Map(entries.map(entry => [chatEntryIdentity(entry), entry]))
    for (const entry of entries) {
      if (entry.role !== "assistant") continue
      for (const record of entry.processContextRecords ?? []) {
        const context = contextRecordEntry(record)
        if (context) rows.set(chatEntryIdentity(context), context)
      }
    }
    return rows
  }, [entries])
  const selected = selection && rows.get(selection.row)
  const assistant = selected?.role === "assistant" ? selected : null
  const context = selected?.role === "system" ? selected.contextRecord : undefined
  const run = assistant?.runId ?? context?.run_id
  const observationRun = assistant?.runId ?? (context?.kind === "injection" && context.conversation_id === conversation ? context.run_id : null)
  const selectedAttempts = selection?.modelStep ? attempts.get(selection.modelStep) : undefined
  const earlier = async () => { if (!hasOlder || loading) return false; return loadOlder() }
  return <section data-slot="conversation-trajectory" className="flex min-h-0 flex-1 flex-col">
    <HistoryReadStatus read={index} />
    <HistoryReadStatus read={detail} />
    <div className="min-h-0 flex-1"><TrajectoryLedger turns={turns} language={i18n.language} accessToken={accessToken} hasOlder={hasOlder}
      loading={loading} initialLoading={initialLoading} loadOlder={earlier} focus={focus} onSelected={setSelection}
      renderContextDetail={(id, tab, preview) => {
        const entry = rows.get(id)
        const record = entry?.role === "system" ? entry.contextRecord : undefined
        if (record?.kind !== "injection" || record.conversation_id !== conversation) return null
        return <TrajectoryContextDetail key={record.id} record={record} tab={tab} preview={preview}
          accessToken={accessToken} inspection={inspection} />
      }} /></div>
    {selected && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-3" data-trajectory-actions="">
      <Button size="sm" variant="ghost" onClick={() => returnTo(chatEntryIdentity(selected), context?.kind === "compaction" && !!contextProcessOwner(context))}>{t("workbench.dialogue")}</Button>
      {selection?.protocolId && <code className="select-all text-xs">{t("workbench.callId")} · {selection.protocolId}</code>}
      {run && accessToken && conversation && <Button size="sm" variant="ghost" aria-expanded={nodeRun === run}
        onClick={() => setNodeRun(current => current === run ? null : run)}>{t("chat.contextRecords.nodes")}</Button>}
      {assistant?.runId && accessToken && conversation &&
        <FrozenSettings key={assistant.runId} token={accessToken} conversation={conversation} run={assistant.runId} />}
      {inspection.status === "allowed" && observationRun && accessToken && conversation &&
        <Button size="sm" variant="ghost" aria-expanded={selectedRun === observationRun}
          onClick={() => selectRun(selectedRun === observationRun ? undefined : observationRun)}>{t("workbench.modelObservation")}</Button>}
    </div>}
    {context?.kind === "compaction" && <div className="max-h-[40%] shrink-0 overflow-y-auto border-t px-3"><ContextRecordRow record={context} accessToken={accessToken} /></div>}
    {run && nodeRun === run && accessToken && conversation &&
      <RunNodeDetails key={run} accessToken={accessToken} conversation={conversation} run={run} />}
    {selectedAttempts && <div className="max-h-36 shrink-0 overflow-auto border-t px-3"><ModelAttempts key={selection?.modelStep} attempts={selectedAttempts} /></div>}
    {assistant && assistant.subagentOrder.length > 0 && <div className="max-h-40 overflow-auto"><WebNodeList pane={emptyPane} accessToken={accessToken} subagentOrder={assistant.subagentOrder} subagents={assistant.subagents} /></div>}
    {inspection.status === "allowed" && selectedRun && selectedRun === observationRun && accessToken && conversation && <section data-slot="trajectory-model" className="max-h-[45%] overflow-auto border-t">
      <RunObservationContent key={conversation + selectedRun} accessToken={accessToken} conversationId={conversation} runId={selectedRun} /></section>}
  </section>
}

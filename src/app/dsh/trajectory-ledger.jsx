import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { TrajectoryToolbar } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/TrajectoryToolbar.tsx"
import { TrajectoryTimeline } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/TrajectoryTimeline.tsx"
import { TrajectoryTable } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/TrajectoryTable.tsx"
import { TrajectorySearchIndex } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/trajectory-search-index.ts"
import { trajectoryTimelineFocusIndexes } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/timeline.ts"
import { en, zh } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/locales.ts"
import css from "@deepseek-ai/dsh-client-ui-trajectory/src/client/views.module.css"
import { ImageGallery } from "@/components/app/image-gallery"
import { viewLocale } from "./view-locale"

// Manual folds keep stable record identities when an older page is inserted.
function useFolds(ids) {
  const [folds, setFolds] = useState(() => new Set())
  const all = ids.length > 0 && ids.every(id => folds.has(id))
  const toggle = id => setFolds(previous => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAll = () => setFolds(previous => {
    const next = new Set(previous)
    for (const id of ids) { if (all) next.delete(id); else next.add(id) }
    return next
  })
  return { folds, all, toggle, toggleAll }
}

export function TrajectoryLedger({ turns, language, accessToken, hasOlder, loading, initialLoading, loadOlder, focus, onSelected, renderContextDetail }) {
  const t = useMemo(() => {
    const translate = viewLocale(language, zh, en)
    return (key, values) => hasOlder && key === "turn.label"
      ? (language.startsWith("zh") ? "本页第 " + values.turn + " 轮" : "Turn " + values.turn + " on this page")
      : translate(key, values)
  }, [language, hasOlder])
  const [query, setQuery] = useState("")
  const [duration, setDuration] = useState(false)
  const [actual, setActual] = useState(false)
  const [range, setRange] = useState(null)
  const [selection, setSelection] = useState(null)
  const [hover, setHover] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [searchIndex] = useState(() => new TrajectorySearchIndex())
  const appliedFocus = useRef(null)
  const mode = duration ? (actual ? "actual" : "duration") : (actual ? "time" : "sequence")
  const records = useMemo(() => turns.flatMap(turn => turn.groups.flatMap(group => group.cells)), [turns])
  const indexes = useMemo(() => new Map(records.map(cell => [cell.index, cell])), [records])
  const selectedRecord = records.find(cell => cell.recordId === selectedId) ?? null
  const selectedIndex = selectedRecord?.index ?? null
  const captureSelection = useCallback(index => setSelectedId(indexes.get(index)?.recordId ?? null), [indexes])
  const turnFolds = useFolds(turns.filter(turn => turn.turn !== null && turn.groups.reduce((n, g) => n + g.cells.length, 0) > 1).map(turn => turn.anchor))
  const foldedNumbers = new Set(turns.filter(turn => turnFolds.folds.has(turn.anchor)).map(turn => turn.turn))
  const callFolds = useFolds(records.filter((cell,i) => cell.kind === "message" && records[i + 1]?.kind === "tool").map(cell => cell.recordId))
  const subFolds = useFolds(records.filter((cell,i) => cell.kind === "tool" && records[i + 1]?.kind === "subtool").map(cell => cell.recordId))
  const hits = useMemo(() => {
    if (!query.trim()) return null
    searchIndex.update([turns])
    const matched = searchIndex.search(query)
    return new Set(records.filter(cell => matched?.has(cell.recordId)).map(cell => cell.index))
  }, [turns, records, query, searchIndex])
  const rangeHits = useMemo(() => range && trajectoryTimelineFocusIndexes(turns, range, mode), [turns, range, mode])
  const select = index => {
    const cell = indexes.get(index)
    if (!cell) return
    const owner = turns.find(turn => turn.groups.some(group => group.cells.includes(cell)))
    if (owner && turnFolds.folds.has(owner.anchor)) turnFolds.toggle(owner.anchor)
    const peers = owner?.groups.find(group => group.cells.includes(cell))?.cells ?? []
    if (cell.kind === "tool" || cell.kind === "subtool") {
      const pos = peers.indexOf(cell)
      for (let i=pos-1;i>=0;i--) {
        if (peers[i].kind === "tool" && cell.kind === "subtool" && subFolds.folds.has(peers[i].recordId)) subFolds.toggle(peers[i].recordId)
        if (peers[i].kind === "message") { if (callFolds.folds.has(peers[i].recordId)) callFolds.toggle(peers[i].recordId); break }
      }
    }
    if (hits && !hits.has(index)) setQuery("")
    setRange(null)
    setSelection({ index })
  }
  useEffect(() => {
    if (!focus || focus === appliedFocus.current) return
    const target = records.find(cell => cell.row === focus.row && (!focus.call || cell.nodeId === focus.call))
    if (target) { appliedFocus.current = focus; select(target.index) }
  })
  useEffect(() => { onSelected(selectedRecord) }, [onSelected, selectedRecord])
  const renderSlot = useCallback((name, props) => name === "conversation.trajectory.images" && accessToken
    ? <ImageGallery images={props.images.map(ref => ref.attachment.image).filter(Boolean)} accessToken={accessToken} /> : null, [accessToken])
  return <div className={css.root} style={{ "--dsh-composer-height": "0px" }}>
    <TrajectoryToolbar t={t} actualDuration={duration} onActualDurationChange={value => { setDuration(value); setRange(null) }}
      actualTime={actual} onActualTimeChange={value => { setActual(value); setRange(null) }}
      allTurnsCollapsed={turnFolds.all} onToggleAllTurns={turnFolds.toggleAll}
      allAssistantsCollapsed={callFolds.all} onToggleAllAssistants={callFolds.toggleAll}
      allSubCallsCollapsed={subFolds.all} onToggleAllSubCalls={subFolds.toggleAll} searchQuery={query} onSearchQueryChange={setQuery} />
    <TrajectoryTimeline t={t} turns={turns} mode={mode} range={range} onRangeChange={setRange}
      hasEarlierRecords={hasOlder} onLoadEarlier={loadOlder} selectedIndex={selectedIndex} searchMatchIndexes={hits}
      onRecordSelect={select} onRecordFocus={index => setHover({ index })} />
    <div className={css.ledger}><TrajectoryTable t={t} turns={turns} renderContextDetail={renderContextDetail} renderSlot={renderSlot} historyLoading={initialLoading}
      olderHistoryLoading={loading} hasOlderRecords={hasOlder} onLoadOlder={loadOlder}
      historyStartSeq={records[0]?.sourceSeq} recordSelection={selection} recordFocus={hover} onSelectedIndexChange={captureSelection}
      timelineFocusIndexes={rangeHits} searchMatchIndexes={hits} onClearSelection={() => setRange(null)}
      onRecordSelect={index => { if (rangeHits && !rangeHits.has(index)) setRange(null) }}
      collapsedTurns={foldedNumbers} onToggleTurn={number => { const turn = turns.find(item => item.turn === number); if (turn) turnFolds.toggle(turn.anchor) }} collapsedAssistants={callFolds.folds} onToggleAssistant={callFolds.toggle}
      collapsedTools={subFolds.folds} onToggleTool={subFolds.toggle} /></div>
  </div>
}

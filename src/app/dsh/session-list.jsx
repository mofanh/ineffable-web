import { useEffect, useRef, useState } from "react"
import { useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Archive, ArchiveRestore, Check, Copy, Ellipsis, Pencil, Pin, PinOff, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react"
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import { SessionNodeItem } from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.tsx"
import { en, zh } from "@deepseek-ai/dsh-client-ui-workspace/src/client/locales.ts"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import row from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.module.css"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { ConversationTitleEditor } from "@/features/chat/components/conversation-title-editor"
import { useSidebarSearch } from "@/features/chat/model/use-sidebar-search"
import { getConversation } from "@/lib/api/api-client"
import { getConversationRuntimeStatus } from "@/features/chat/model/conversation-runtime-status"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { viewLocale } from "./view-locale"

export function DshSessionList(props) {
  const { currentSessionId, accessToken } = useAuthSession()
  return <SessionList key={currentSessionId} {...props} session={currentSessionId} token={accessToken} />
}

function SessionList({ items, selected, onSelect, onRefresh, token, session }) {
  const { t, i18n } = useTranslation()
  const { key: locationKey } = useLocation()
  const labels = viewLocale(i18n.language, zh, en)
  const { renameConversation, updateSidebar } = useConversationSession()
  const [query, setQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [archived, setArchived] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [menu, setMenu] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const [revision, setRevision] = useState(0)
  const titleClick = useRef(null)
  const busy = useRef(new Set())
  const searchButton = useRef(null)
  const tree = useRef(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(clock)
  }, [])
  const term = query.trim()
  const needle = term.toLocaleLowerCase()
  const history = useSidebarSearch(token, session, term, archived, revision)
  const byId = new Map(items.map(item => [item.id, item]))
  const visible = new Map(items.filter(item => !!item.archived === archived &&
    (!needle || item.title.toLocaleLowerCase().includes(needle) || item.id.toLocaleLowerCase().includes(needle)))
    .map(item => [item.id, item]))
  for (const hit of history.matches) {
    const local = byId.get(hit.id)
    if (local && !!local.archived !== archived) continue
    visible.set(hit.id, { ...(local ?? { id: hit.id, title: hit.title || t("chat.gateway.unnamed"), archived: hit.archived, pinned: hit.pinned, updatedAt: hit.updated_at }), snippet: hit.snippet })
  }
  const results = Array.from(visible.values())
  if (!term) results.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))

  function cancelTitleClick() {
    clearTimeout(titleClick.current?.timer)
    titleClick.current = null
  }
  useEffect(() => cancelTitleClick, [locationKey, selected, searching, archived])
  function clickRow(item, event) {
    const title = event.target.closest("." + row.title)
    if (!title || item.archived || !event.detail || window.matchMedia("(hover: none)").matches) {
      openItem(item)
      return
    }
    if (event.detail !== 1) return
    cancelTitleClick()
    titleClick.current = { id: item.id, timer: setTimeout(() => openItem(item), 320) }
  }
  function renameFromTitle(item) {
    if (titleClick.current?.id !== item.id) return
    cancelTitleClick()
    setRenaming(item)
  }
  function closeSearch(restoreFocus = false) {
    setSearching(false)
    setQuery("")
    if (restoreFocus) requestAnimationFrame(() => searchButton.current?.focus())
  }
  function openItem(item) {
    cancelTitleClick()
    if (item.archived) { notify.info({ title: labels("toast.archivedNotOpenable") }); return }
    closeSearch()
    onSelect(item.id)
  }
  function openMenu(item, trigger, point) {
    cancelTitleClick()
    const opening = { item, trigger, point }
    setMenu(opening)
    if (byId.has(item.id) || item.archived) return
    const owns = captureAuthSession(token, session)
    void getConversation(token, item.id).then(detail => {
      if (!owns()) return
      setMenu(current => current !== opening ? current : { ...current, item: { ...item,
        pinned: detail.sidebar_pinned, archived: detail.status === "archived", runtimeStatus: getConversationRuntimeStatus(detail),
        runId: detail.current_run?.id, epoch: detail.current_run?.execution_epoch,
      } })
    }).catch(error => { if (owns()) notify.error({ title: normalizeAppError(error).message }) })
  }
  async function runAction(action, item) {
    setMenu(null)
    if (action === "rename") { setRenaming(item); return }
    if (action === "copy") { await copyTextToClipboard(item.id); return }
    if (busy.current.has(item.id)) return
    const owns = captureAuthSession(token, session)
    busy.current.add(item.id)
    try {
      const change = action === "pin" ? { action, pinned: !item.pinned }
        : action === "read" ? { action, run_id: item.runId, execution_epoch: item.epoch } : { action }
      await updateSidebar(item.id, change)
      if (owns()) setRevision(value => value + 1)
    } catch (error) {
      if (owns()) notify.error({ title: normalizeAppError(error).message })
    } finally { busy.current.delete(item.id) }
  }

  const target = menu?.item
  const actions = target ? [
    !target.archived && { id: "pin", label: labels(target.pinned ? "menu.unpinSession" : "menu.pinSession"), icon: target.pinned ? <PinOff size={15} /> : <Pin size={15} /> },
    !target.archived && { id: "rename", label: labels("rename"), icon: <Pencil size={15} /> },
    (target.runtimeStatus === "failed" || target.runtimeStatus === "completed_unread") && target.runId && target.epoch != null &&
      { id: "read", label: labels("menu.markRead"), icon: <Check size={15} /> },
    { id: "copy", label: labels("menu.sessionId"), icon: <Copy size={15} /> },
    { type: "separator", id: "divider" },
    { id: target.archived ? "restore" : "archive", label: labels(target.archived ? "menu.unarchiveSession" : "menu.archiveSession"), icon: target.archived ? <ArchiveRestore size={15} /> : <Archive size={15} /> },
  ].filter(Boolean) : []

  function contextHandlers(item, handlers) {
    return { ...handlers, onContextMenu(event) {
      event.preventDefault()
      openMenu(item, event.currentTarget, { x: event.clientX, y: event.clientY })
    }, onKeyDown(event) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault()
        const bounds = event.currentTarget.getBoundingClientRect()
        openMenu(item, event.currentTarget, { x: bounds.left + 12, y: bounds.bottom })
      } else handlers?.onKeyDown?.(event)
    } }
  }
  function menuButton(item, className, label) {
    return <button type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={target?.id === item.id}
      onClick={event => {
        event.stopPropagation()
        const bounds = event.currentTarget.getBoundingClientRect()
        openMenu(item, event.currentTarget, { x: bounds.left, y: bounds.bottom })
      }}><Ellipsis size={16} /></button>
  }
  function renderSearchResult(item) {
    const selectedRow = selected === item.id
    return <div key={item.id} role="treeitem" tabIndex={0} aria-selected={selectedRow}
      className={[row.searchResultRow, selectedRow && row.selected, item.archived && row.archived].filter(Boolean).join(" ")}
      onClick={() => openItem(item)} {...contextHandlers(item, { onKeyDown(event) {
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openItem(item) }
      } })}>
      <div className={row.searchResultHeading}>
        <span aria-hidden="true" className={row.slot} />
        <span className={row.searchResultTitle}>{item.title}</span>
        <span className={row.rowActions}>{menuButton(item, row.iconButton, labels("actions.session.aria", { name: item.title }))}</span>
      </div>
      {item.snippet && <div className={row.searchResultMeta}><span className={row.searchResultSnippet}>{item.snippet}</span></div>}
    </div>
  }
  function renderRow(item) {
    const state = item.runtimeStatus
    const date = Date.parse(item.updatedAt ?? "")
    const node = { id: item.id, title: item.title, blank: false, pinned: item.pinned, archived: item.archived,
      updatedAt: Number.isFinite(date) ? date : now, running: state === "running", runningSubagentCount: 0,
      completed: state === "completed_unread" || state === "failed", failed: state === "failed",
      pendingInteraction: state === "awaiting_human" ? (item.pendingNeed === "approval" ? "approval" : "question") : undefined }
    return <SessionNodeItem key={item.id} node={node} currentId={selected} now={now} onOpen={() => openItem(item)}
      useContextMenu={() => ({ getTriggerProps: (_target, handlers) => ({ ...contextHandlers(item, handlers), onClick: event => clickRow(item, event) }) })}
      useContextMenuTarget={select => select(menu ? { kind: "session", value: { sessionId: menu.item.id } } : null)}
      useSessionAccess={(_id, action) => action === "session/rename" && !item.archived}
      onRenameRequest={() => renameFromTitle(item)}
      renderFactorySlot={(name, props) => name === "contextMenu.button" && menuButton(item, props.className, props.label)}
      renderSlot={name => name === "sidebar.session.row.trailing" && state === "suspended" ? t("chat.header.status.suspended") : null}
      t={(key, values) => {
        if (state === "suspended" && key === "status.idle") return t("chat.header.status.suspended")
        if (!Number.isFinite(date) && (key.startsWith("time.") || key.startsWith("hoverTime."))) return ""
        return labels(key, values)
      }} />
  }

  return <nav aria-label={t("workbench.conversations")} className={section.root}>
    <div className={section.sectionHeader} style={{ marginInlineEnd: 0 }}>
      {searching ? <input type="search" autoFocus className="h-7 min-w-0 flex-1 rounded-md border px-2 text-sm" maxLength={200} value={query}
        aria-label={t("chat.header.search")} placeholder={t("chat.header.search")} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape") { event.stopPropagation(); closeSearch(true) }
          else if (event.key === "ArrowDown") { event.preventDefault(); tree.current?.querySelector('[role=treeitem]')?.focus() }
          else if (event.key === "Enter" && term && results[0]) { event.preventDefault(); openItem(results[0]) }
        }} /> : <span className={section.sectionLabel}>{archived ? labels("viewOptions.onlyArchived") : t("workbench.conversations")}</span>}
      <div className={section.headerActions} style={{ marginInlineStart: "auto" }}>
        <button ref={searchButton} type="button" className={section.searchButton} aria-label={searching ? t("common.close") : t("chat.header.search")}
          onClick={() => searching ? closeSearch(true) : setSearching(true)}>{searching ? <X size={15} /> : <Search size={15} />}</button>
        {!searching && <Menu open={optionsOpen} onClose={() => setOptionsOpen(false)} portal autoFocus align="end"
          anchor={<button type="button" aria-label={labels("viewOptions.label")} aria-haspopup="menu" aria-expanded={optionsOpen}
            className={section.searchButton} onClick={() => setOptionsOpen(!optionsOpen)}><SlidersHorizontal size={15} /></button>}
          selectedId={archived ? "archived" : "active"} items={[
            { id: "active", label: labels("viewOptions.hideArchived") }, { id: "archived", label: labels("viewOptions.onlyArchived") },
            { type: "separator", id: "divider" }, { id: "refresh", label: t("common.refresh"), icon: <RefreshCw size={14} /> },
          ]} onSelect={id => { setOptionsOpen(false); if (id === "refresh") { onRefresh(); setRevision(value => value + 1) } else setArchived(id === "archived") }} />}
      </div>
    </div>
    <div ref={tree} className={section.flatList} role="tree" aria-label={t("workbench.conversations")} data-dsh-session-list="">
      {results.map(term ? renderSearchResult : renderRow)}
    </div>
    {history.pending && <div role="status" className={section.searchStatus}>{labels("search.pending")}</div>}
    {history.error && <div role="alert" className={section.searchStatus}>{history.error} <button type="button" onClick={history.load}>{t("common.retry")}</button></div>}
    {!history.pending && !history.error && !results.length && <div className={section.searchStatus}>{labels(term ? "empty.noMatches" : archived ? "empty.noneArchived" : "empty.none")}</div>}
    {history.cursor && !history.pending && !history.error && <button type="button" className={section.searchStatus} onClick={history.load}>{t("common.loadMore")}</button>}
    {menu && <Menu open portal contextual autoFocus anchor={null} anchorPoint={menu.point} returnFocus={() => menu.trigger}
      items={actions} onClose={() => setMenu(null)} onSelect={action => void runAction(action, menu.item)} />}
    {renaming && <ConversationTitleEditor key={renaming.id} title={renaming.title} onDismiss={() => setRenaming(null)} onSave={async title => {
      const owns = captureAuthSession(token, session)
      await renameConversation(renaming.id, title)
      if (owns()) setRevision(value => value + 1)
    }} />}
  </nav>
}

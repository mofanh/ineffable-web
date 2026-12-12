import { Fragment, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import {
  IconArchiveOutlineRegular, IconBranchOutlineRegular, IconCopyOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular,
  IconFolderOpenRegular, IconMailReadOutlineRegular, IconMailUnreadOutlineRegular, IconPinFillRegular, IconPinOutlineRegular,
  IconTrashOutlineRegular, IconUnarchiveOutlineRegular,
} from "@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx"
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import { Tooltip } from "@deepseek-ai/dsh-client-ui-primitives/src/Tooltip.tsx"
import { SessionNodeItem } from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.tsx"
import { en, zh } from "@deepseek-ai/dsh-client-ui-workspace/src/client/locales.ts"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import row from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.module.css"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { ConversationTitleEditor } from "@/features/chat/components/conversation-title-editor"
import { useSidebarSearch } from "@/features/chat/model/use-sidebar-search"
import { getConversation } from "@/lib/api/api-client"
import { addConversationDirectory, removeConversationDirectory, renameConversationDirectory } from "@/features/chat/api/conversation-sidebar"
import { getConversationRuntimeStatus } from "@/features/chat/model/conversation-runtime-status"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { usePageActive } from "@/lib/app/page-activity"
import { captureConversationNavigation } from "@/routes/conversation-path"
import { AppDialog, AppDialogFooter } from "@/components/app/app-dialog"
import { Button } from "@/components/ui/button"
import { viewLocale } from "./view-locale"
import { ConversationListScroller, ConversationReturnContext } from "./frame-seats"
import { SessionSearchHeader } from "./session-search-header"
import { SessionRows } from "./session-rows"
import { WorkingDirectoryGroups } from "./working-directory-groups"
import { WorkingDirectoryPicker } from "./working-directory-picker"
import { ConversationDrag, DockActions } from "./resource-actions"
import { useSidebarOrder } from "./sidebar-order"
import { matchSidebarShortcut, sidebarShortcut } from "./sidebar-shortcuts"

export function DshSessionList(props) {
  const { currentSessionId, currentUser, accessToken } = useAuthSession()
  return <SessionList key={currentSessionId + ":" + currentUser?.id} {...props} session={currentSessionId} token={accessToken} owner={currentUser?.id} />
}

function CurrentSidebarConversation({ id }) {
  const register = useContext(ConversationReturnContext)?.registerSidebarConversation
  useLayoutEffect(() => register?.(id), [register, id])
  return null
}

function readToggleAction(item) {
  if (!item?.runId || item.epoch == null || item.archived ||
      !["completed", "failed", "cancelled"].includes(item.runStatus)) return null
  return item.runtimeStatus === "failed" || item.runtimeStatus === "completed_unread" ? "read" : "unread"
}

function SessionList({ items, selected, onSelect, onStartDirectory, token, session, owner }) {
  const { t, i18n } = useTranslation()
  const { key: locationKey, pathname } = useLocation()
  const labels = viewLocale(i18n.language, zh, en)
  const { renameConversation, forkConversation, updateSidebar, archiveDirectory, workingDirectories, refreshConversations, hasMoreActiveConversations,
    loadMoreActiveConversations, getConversationSelectionIdentity, currentConversationId, selectionVersion } = useConversationSession()
  const dock = useContext(DockActions)
  const dockDrag = useContext(ConversationDrag)
  const [query, setQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)
  const [archiveView, setArchiveView] = useState("active")
  const archived = archiveView === "archived"
  const allStates = archiveView === "all"
  const [menu, setMenu] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const [revision, setRevision] = useState(0)
  const groupingKey = "ineffable.ui.sidebar.grouping." + owner
  const [view, setView] = useState(() => {
    const saved = window.localStorage.getItem(groupingKey)
    return saved === "flat" || saved === "tree" ? saved : "directory"
  })
  const [picker, setPicker] = useState(false)
  const [directoryAction, setDirectoryAction] = useState(null)
  const [removingDirectory, setRemovingDirectory] = useState(false)
  const grouped = view !== "flat"
  const preferences = useSidebarOrder(owner)
  const [drag, setDrag] = useState(null)
  const titleClick = useRef(null)
  const busy = useRef(new Set())
  const bindScrollerRef = useContext(ConversationListScroller)
  const tree = useRef(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(clock)
  }, [])
  const term = query.trim()
  const pageActive = usePageActive()
  const browsing = !!bindScrollerRef && pageActive && !archived && !term
  useEffect(() => {
    if (!browsing || !hasMoreActiveConversations) return
    let stopped = false
    async function readOlderPages() {
      let more = true
      while (!stopped && more) more = await loadMoreActiveConversations()
    }
    void readOlderPages()
    return () => { stopped = true }
  }, [browsing, hasMoreActiveConversations, loadMoreActiveConversations, revision])

  const needle = term.toLocaleLowerCase()
  const history = useSidebarSearch(token, session, term, archived || (allStates && !term), revision, allStates && !!term)
  const byId = new Map(items.map(item => [item.id, item]))
  const visible = new Map(items.filter(item => (allStates || !!item.archived === archived) &&
    (!needle || item.title.toLocaleLowerCase().includes(needle) || item.id.toLocaleLowerCase().includes(needle)))
    .map(item => [item.id, item]))
  for (const hit of history.matches) {
    const local = byId.get(hit.id)
    if (!allStates && (local?.archived ?? hit.archived) !== archived) continue
    visible.set(hit.id, { ...(local ?? { id: hit.id, title: hit.title || t("chat.gateway.unnamed"), archived: hit.archived,
      pinned: hit.pinned, updatedAt: hit.updated_at, workingDirectoryId: hit.working_directory_id }), snippet: hit.snippet })
  }
  const results = term ? Array.from(visible.values()) : preferences.sort(Array.from(visible.values()), grouped ? "recent" : "flat")
  const directoryIds = new Set(workingDirectories.map(directory => directory.id))
  function orderKey(item) {
    return grouped ? directoryIds.has(item.workingDirectoryId) ? item.workingDirectoryId : "default" : "flat"
  }
  function rowDrag(item) {
    if (item.archived || term) return undefined
    const reorder = preferences.mode === "manual"
    if (!reorder && !dockDrag?.enabled) return undefined
    const key = orderKey(item)
    const active = reorder && drag !== null && drag.key === key && drag.pinned === !!item.pinned
    return {
      start: () => { if (reorder) setDrag({ id: item.id, key, pinned: !!item.pinned }) },
      active,
      marker: active && drag.over === item.id ? drag.half : null,
      hover: half => setDrag(current => current && { ...current, over: item.id, half }),
      drop: half => {
        if (active) {
          const ordered = preferences.sort(results.filter(candidate => orderKey(candidate) === key), key)
          preferences.move(ordered, key, drag.id, item.id, half)
        }
        setDrag(null)
      },
      end: () => setDrag(null),
    }
  }

  function cancelTitleClick() {
    clearTimeout(titleClick.current?.timer)
    titleClick.current = null
  }
  function expandSearch() {
    cancelTitleClick()
    setSearching(true)
    setFocusRequest(value => value + 1)
  }
  useEffect(() => cancelTitleClick, [locationKey, selected, term, archiveView])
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
  const closeSearch = useCallback(() => {
    setSearching(false)
    setQuery("")
  }, [])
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
        pinned: detail.sidebar_pinned, archived: detail.status === "archived", runtimeStatus: getConversationRuntimeStatus(detail), subagentActivity: detail.subagent_activity,
        runId: detail.current_run?.id, epoch: detail.current_run?.execution_epoch,
        runStatus: detail.current_run?.status,
        hasHistory: !!detail.last_message_at,
        workingDirectoryId: detail.working_directory_id,
      } })
    }).catch(error => { if (owns()) notify.error({ title: normalizeAppError(error).message }) })
  }
  async function runAction(action, item) {
    setMenu(null)
    if (action === "rename") { setRenaming(item); return }
    if (action === "copy") { await copyTextToClipboard(item.id); return }
    if (busy.current.has(item.id)) return
    const owns = captureAuthSession(token, session)
    const ownsNavigation = captureConversationNavigation()
    const selection = getConversationSelectionIdentity()
    busy.current.add(item.id)
    try {
      if (action === "fork") {
        const fork = await forkConversation(item.id)
        if (owns() && ownsNavigation() && getConversationSelectionIdentity().version === selection.version) onSelect(fork.id)
        return
      }
      const change = action === "pin" ? { action, pinned: !item.pinned }
        : action === "read" || action === "unread" ? { action, run_id: item.runId, execution_epoch: item.epoch }
        : action.startsWith("move:") ? { action: "move", working_directory_id: action.slice(5) || null }
        : { action }
      await updateSidebar(item.id, change)
      if (owns()) setRevision(value => value + 1)
    } catch (error) {
      if (owns()) notify.error({ title: normalizeAppError(error).message })
    } finally { busy.current.delete(item.id) }
  }

  const target = menu?.item
  const readToggle = readToggleAction(target)
  const directory = menu?.directory
  const defaultDirectory = t("sidebarDirectory.default")
  const folderActions = directory ? [
    directory.id && { id: "open", label: t("sidebarDirectory.open"), icon: <IconFolderOpenRegular /> },
    directory.id && { id: "rename", label: labels("rename"), icon: <IconEditOutlineRegular /> },
    !archived && { id: "archive-conversations", label: t("directoryArchive.label"), icon: <IconArchiveOutlineRegular /> },
    directory.id && { type: "separator", id: "divider" },
    directory.id && { id: "remove", label: t("sidebarDirectory.remove"), icon: <IconTrashOutlineRegular />, danger: true },
  ].filter(Boolean) : []
  const actions = target ? [
    !target.archived && { id: "pin", label: labels(target.pinned ? "menu.unpinSession" : "menu.pinSession"), icon: target.pinned ? <IconPinFillRegular /> : <IconPinOutlineRegular /> },
    !target.archived && { id: "rename", label: labels("rename"), icon: <IconEditOutlineRegular />, shortcut: sidebarShortcut("session.rename") },
    readToggle &&
      (readToggle === "read" ? { id: "read", label: labels("menu.markRead"), icon: <IconMailReadOutlineRegular />, shortcut: sidebarShortcut("session.toggleRead") }
        : { id: "unread", label: labels("menu.markUnread"), icon: <IconMailUnreadOutlineRegular />, shortcut: sidebarShortcut("session.toggleRead") }),
    target.hasHistory && { id: "fork", label: labels("menu.fork"), icon: <IconBranchOutlineRegular />, shortcut: sidebarShortcut("session.fork") },
    workingDirectories.length > 0 && { id: "move", label: t("sidebarDirectory.move"), icon: <IconFolderOpenRegular />,
      submenu: [{ id: "move:", label: defaultDirectory, disabled: !target.workingDirectoryId },
        ...workingDirectories.map(group => ({ id: "move:" + group.id, label: group.title, disabled: group.id === target.workingDirectoryId }))] },
    { id: "copy", label: labels("menu.sessionId"), icon: <IconCopyOutlineRegular /> },
    { type: "separator", id: "divider" },
    { id: target.archived ? "restore" : "archive", label: labels(target.archived ? "menu.unarchiveSession" : "menu.archiveSession"),
      icon: target.archived ? <IconUnarchiveOutlineRegular /> : <IconArchiveOutlineRegular />,
      shortcut: target.archived ? undefined : sidebarShortcut("session.archive") },
  ].filter(Boolean) : []

  const onShortcut = useEffectEvent(event => {
    if (!token || !selected || menu || !pathname.startsWith("/chat/")) return
    const current = byId.get(selected)
    if (!current || current.archived) return
    const command = matchSidebarShortcut(event, ["session.rename", "session.archive", "session.toggleRead", "session.fork"])
    if (!command) return
    const readToggle = readToggleAction(current)
    if (command === "session.toggleRead" && !readToggle) return
    if (command === "session.fork" && !current.hasHistory) return
    event.preventDefault()
    if (command === "session.rename") void runAction("rename", current)
    else if (command === "session.archive") void runAction("archive", current)
    else if (command === "session.fork") void runAction("fork", current)
    else if (command === "session.toggleRead") void runAction(readToggle, current)
  })
  const onNavigationCommand = useEffectEvent(event => {
    if (!token || event.detail?.session !== session) return
    setMenu(null)
    if (event.detail?.command === "session.search") expandSearch()
    else if (event.detail?.command === "workspace.add") setPicker(true)
  })
  useEffect(() => {
    const keydown = event => onShortcut(event)
    const command = event => onNavigationCommand(event)
    window.addEventListener("keydown", keydown)
    window.addEventListener("ineffable:sidebar-command", command)
    return () => {
      window.removeEventListener("keydown", keydown)
      window.removeEventListener("ineffable:sidebar-command", command)
    }
  }, [])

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
  function menuButton(item, className, label, isDirectory = false) {
    return <button type="button" className={className} aria-label={label} aria-haspopup="menu"
      aria-expanded={(isDirectory ? directory : target)?.id === item.id}
      onClick={event => {
        event.stopPropagation()
        const bounds = event.currentTarget.getBoundingClientRect()
        const point = { x: bounds.left, y: bounds.bottom }
        if (isDirectory) openDirectoryMenu(item, event.currentTarget, point)
        else openMenu(item, event.currentTarget, point)
      }}><IconEllipsisOutlineRegular size={16} /></button>
  }
  function openDirectoryMenu(directory, trigger, point) {
    cancelTitleClick()
    setMenu({ directory, trigger, point })
  }
  function changeGrouping(mode) {
    setView(mode)
    if (owner) window.localStorage.setItem(groupingKey, mode)
  }
  async function addDirectory(candidate) {
    const owns = captureAuthSession(token, session)
    const ownsNavigation = captureConversationNavigation()
    const selection = getConversationSelectionIdentity()
    const saved = await addConversationDirectory(token, candidate)
    if (!owns()) return
    await refreshConversations()
    if (!owns()) return
    if (view === "flat") changeGrouping("directory")
    setPicker(false)
    if (ownsNavigation() && getConversationSelectionIdentity().version === selection.version) {
      await onStartDirectory?.(saved)
    }
  }
  function selectDirectoryAction(action, target) {
    setMenu(null)
    if (action === "open") {
      dock?.openResource({ kind: "machine", environment: target.environment_id, path: target.path, directory: true })
    } else setDirectoryAction({ action, target })
  }
  async function applyDirectoryAction() {
    if (!directoryAction || removingDirectory) return
    const owns = captureAuthSession(token, session)
    setRemovingDirectory(true)
    try {
      if (directoryAction.action === "archive-conversations") {
        const count = await archiveDirectory(directoryAction.target.id)
        if (!owns()) return
        setRevision(value => value + 1)
        notify.info({ title: t("directoryArchive.done", { count }) })
      } else {
        await removeConversationDirectory(token, directoryAction.target.id)
        if (!owns()) return
        await refreshConversations()
      }
      if (owns()) setDirectoryAction(null)
    } catch (error) {
      if (owns()) notify.error({ title: normalizeAppError(error).message })
    } finally {
      if (owns()) setRemovingDirectory(false)
    }
  }
  function conversationRow(item, content) {
    return <Fragment key={item.id}>
      {content}
      {item.id === currentConversationId && !item.archived && <CurrentSidebarConversation id={item.id} />}
    </Fragment>
  }

  function renderSearchResult(item) {
    const selectedRow = selected === item.id
    return conversationRow(item, <div role="treeitem" tabIndex={0} aria-selected={selectedRow}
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
    </div>)
  }
  function renderRow(item) {
    const state = item.runtimeStatus
    const { running = 0, queued = 0, attention = 0 } = item.subagentActivity ?? {}
    const childLabels = [
      running > 0 && t("sessionPanel.childrenRunning", { count: running }),
      queued > 0 && t("sessionPanel.childrenQueued", { count: queued }),
      attention > 0 && t("sessionPanel.childrenAttention", { count: attention }),
    ].filter(Boolean).join(" · ")
    const date = Date.parse(item.updatedAt ?? "")
    const node = { id: item.id, title: item.title, blank: false, pinned: item.pinned, archived: item.archived,
      updatedAt: Number.isFinite(date) ? date : now, running: state === "running", runningSubagentCount: running,
      completed: state === "completed_unread" || state === "failed", failed: state === "failed",
      pendingInteraction: state === "awaiting_human" ? (item.pendingNeed === "plan_review" ? "plan-review" : item.pendingNeed === "approval" ? "approval" : "question") : undefined }
    return conversationRow(item, <SessionNodeItem node={node} currentId={selected} now={now} onOpen={() => openItem(item)}
      drag={rowDrag(item)}
      useContextMenu={() => ({ getTriggerProps: (_target, handlers) => ({ ...contextHandlers(item, handlers), onClick: event => clickRow(item, event),
        onDragStartCapture: event => {
          if (!event.currentTarget.draggable || item.archived) return
          cancelTitleClick()
          dockDrag?.start(item.id, event)
        },
        onDragEndCapture: () => dockDrag?.end(),
      }) })}
      useContextMenuTarget={select => select(menu?.item ? { kind: "session", value: { sessionId: menu.item.id } } : null)}
      useSessionAccess={(_id, action) => !item.archived &&
        (action === "session/rename" || (action === "workspace/insertSessionBefore" && !term && (preferences.mode === "manual" || dockDrag?.enabled)))}
      onRenameRequest={() => renameFromTitle(item)}
      renderFactorySlot={(name, props) => name === "contextMenu.button" && menuButton(item, props.className, props.label)}
      renderSlot={name => {
        if (name === "sidebar.session.row.trailing") return <>
          {state === "suspended" && t("chat.header.status.suspended")}
          {childLabels && <span data-subagent-activity={item.id} aria-label={childLabels} title={childLabels}
            className={attention ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>
            {attention ? "!" : "↳"} {running + queued + attention}
          </span>}
        </>
        if (name !== "sidebar.workspaces.session.row.action") return null
        return <>
          <Tooltip label={labels(item.archived ? "actions.unarchive" : "actions.archive")} side="bottom" align="end" delayMs={500} portal>
            <button type="button" className={row.iconButton} aria-label={labels(item.archived ? "menu.unarchiveSession" : "menu.archiveSession")}
              onClick={() => void runAction(item.archived ? "restore" : "archive", item)}>
              {item.archived ? <IconUnarchiveOutlineRegular size={14} /> : <IconArchiveOutlineRegular size={14} />}
            </button>
          </Tooltip>
          {!item.archived && <Tooltip label={labels(item.pinned ? "actions.unpin" : "actions.pin")} side="bottom" align="end" delayMs={500} portal>
            <button type="button" className={[row.iconButton, item.pinned && row.pinnedAction].filter(Boolean).join(" ")}
              aria-label={labels(item.pinned ? "menu.unpinSession" : "menu.pinSession")} onClick={() => void runAction("pin", item)}>
              {item.pinned ? <IconPinFillRegular size={14} /> : <IconPinOutlineRegular size={14} />}
            </button>
          </Tooltip>}
        </>
      }}
      t={(key, values) => {
        if (state === "suspended" && key === "status.idle") return t("chat.header.status.suspended")
        if (!Number.isFinite(date) && (key.startsWith("time.") || key.startsWith("hoverTime."))) return ""
        return labels(key, values)
      }} />)
  }

  const listLabel = t("workbench.conversations")
  async function refreshList() {
    const owns = captureAuthSession(token, session)
    try {
      await refreshConversations()
      if (owns()) setRevision(value => value + 1)
    } catch (error) {
      if (owns()) notify.error({ title: normalizeAppError(error).message })
    }
  }
  return <nav aria-label={listLabel} className={section.root}>
    <SessionSearchHeader title={archived ? labels("viewOptions.onlyArchived") : grouped ? t("sidebarDirectory.title") : listLabel} labels={labels}
      expanded={searching} onExpand={expandSearch} onClose={closeSearch} query={query} onQuery={setQuery} focusRequest={focusRequest}
      onFirst={() => tree.current?.querySelector(term ? '[role="treeitem"]' : '[data-row-key^="session:"]')?.focus()}
      onOpenFirst={() => { if (results[0]) openItem(results[0]) }}
      archiveView={archiveView} onViewChange={setArchiveView} onRefresh={refreshList}
      view={view} onGroupModeChange={changeGrouping} sort={preferences.mode} onSortChange={preferences.setMode}
      onAddDirectory={token ? () => setPicker(true) : null} />
    <div ref={bindScrollerRef} className={section.listArea} data-sidebar-list-area="">
      <div ref={tree} data-dsh-session-list="">
        {term && <div role="tree" aria-label={listLabel} className={section.searchTree}>{results.map(renderSearchResult)}</div>}
        {grouped ? <WorkingDirectoryGroups items={results} directories={workingDirectories} selected={selected} selectionVersion={selectionVersion}
          visible={!term} archivedOnly={archived}
          tree={view === "tree"} label={listLabel} labels={labels} defaultLabel={defaultDirectory}
          ready={!history.pending} resetKey={archiveView + ":" + preferences.mode} preferences={preferences}
          onStart={onStartDirectory} onMenu={openDirectoryMenu} menu={menu}
          menuButton={(item, style, label) => menuButton(item, style, label, true)} renderRow={renderRow} />
          : <SessionRows key={archiveView} items={results} selected={selected} labels={labels} label={listLabel}
            ready={!history.pending} resetKey={archiveView + ":" + preferences.mode} collapse={!archived} filtering={!!term} renderRow={renderRow} />}
      </div>
      {history.pending && <div role="status" className={section.searchStatus}>{labels("search.pending")}</div>}
      {history.error && <div role="alert" className={section.searchStatus}>{history.error} <button type="button" onClick={history.load}>{t("common.retry")}</button></div>}
      {!history.pending && !history.error && !results.length && <div className={section.searchStatus}>{labels(term ? "empty.noMatches" : archived ? "empty.noneArchived" : "empty.none")}</div>}
      {history.cursor && !history.pending && !history.error && <button type="button" className={section.searchStatus} onClick={history.load}>{t("common.loadMore")}</button>}
    </div>
    {menu && <Menu open portal contextual autoFocus anchor={null} anchorPoint={menu.point} returnFocus={() => menu.trigger}
      items={directory ? folderActions : actions} onClose={() => setMenu(null)} onSelect={action => {
        if (directory) selectDirectoryAction(action, directory)
        else void runAction(action, menu.item)
      }} />}
    {picker && <WorkingDirectoryPicker token={token} onPick={addDirectory} onClose={() => setPicker(false)} />}
    {directoryAction?.action === "rename" && <ConversationTitleEditor title={directoryAction.target.title}
      dialogTitle={t("sidebarDirectory.rename")} onDismiss={() => setDirectoryAction(null)} onSave={async title => {
        const owns = captureAuthSession(token, session)
        await renameConversationDirectory(token, directoryAction.target.id, title)
        if (owns()) await refreshConversations()
      }} />}
    {directoryAction?.action === "remove" && <AppDialog open title={t("sidebarDirectory.remove")}
      onOpenChange={open => { if (!open && !removingDirectory) setDirectoryAction(null) }}>
      <p className="text-sm text-muted-foreground">{t("sidebarDirectory.removeHint")}</p>
      <AppDialogFooter>
        <Button variant="outline" disabled={removingDirectory} onClick={() => setDirectoryAction(null)}>{t("common.cancel")}</Button>
        <Button variant="destructive" disabled={removingDirectory} onClick={() => void applyDirectoryAction()}>{t("sidebarDirectory.remove")}</Button>
      </AppDialogFooter>
    </AppDialog>}
    {directoryAction?.action === "archive-conversations" && <AppDialog open title={t("directoryArchive.label")}
      onOpenChange={open => { if (!open && !removingDirectory) setDirectoryAction(null) }}>
      <p className="text-sm text-muted-foreground">{t("directoryArchive.confirm", { name: directoryAction.target.title })}</p>
      <AppDialogFooter>
        <Button variant="outline" disabled={removingDirectory} onClick={() => setDirectoryAction(null)}>{t("common.cancel")}</Button>
        <Button disabled={removingDirectory} onClick={() => void applyDirectoryAction()}>{t("directoryArchive.label")}</Button>
      </AppDialogFooter>
    </AppDialog>}
    {renaming && <ConversationTitleEditor key={renaming.id} title={renaming.title} onDismiss={() => setRenaming(null)} onSave={async title => {
      const owns = captureAuthSession(token, session)
      await renameConversation(renaming.id, title)
      if (owns()) setRevision(value => value + 1)
    }} />}
  </nav>
}

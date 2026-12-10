import { useState } from "react"
import { clsx } from "clsx"
import { AnimatedRows } from "@deepseek-ai/dsh-client-ui-primitives/src/AnimatedRows.tsx"
import { HoverCardGroup } from "@deepseek-ai/dsh-client-ui-primitives/src/HoverCardGroup.tsx"
import { ProjectRowItem } from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import { SESSION_PAGE_SIZE, SessionOverflow, sessionPage } from "./session-rows"
import styles from "./sidebar.module.css"

function parentDirectories(directories) {
  const byPath = new Map(directories.map(directory => [JSON.stringify([directory.environment_id, directory.path]), directory.id]))
  const result = new Map()
  for (const directory of directories) {
    let path = directory.path
    while (path !== ".") {
      path = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "."
      const parent = byPath.get(JSON.stringify([directory.environment_id, path]))
      if (parent) { result.set(directory.id, parent); break }
    }
  }
  return result
}

export function WorkingDirectoryGroups({ items, directories, selected, selectionVersion, visible, archivedOnly, tree, label, labels, defaultLabel, ready, resetKey,
  preferences, onStart, onMenu, menu, menuButton, renderRow }) {
  const [closed, setClosed] = useState(() => new Set())
  const [revealed, setRevealed] = useState(() => new Map())
  const [userChanges, setUserChanges] = useState(0)
  const [previousSelection, setPreviousSelection] = useState({ id: null, group: undefined, version: -1, ancestors: "" })
  const [drag, setDrag] = useState(null)
  if (!visible) return null
  const parents = tree ? parentDirectories(directories) : new Map()
  const grouped = new Map([[null, []], ...directories.map(directory => [directory.id, []])])
  for (const item of items) (grouped.get(item.workingDirectoryId) ?? grouped.get(null)).push(item)
  const occupied = new Set()
  if (archivedOnly) {
    for (const [id, rows] of grouped) {
      if (!rows.length) continue
      occupied.add(id)
      for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) occupied.add(parent)
    }
  }
  const children = new Map()
  for (const directory of preferences.sort(directories, "directories")) {
    if (archivedOnly && !occupied.has(directory.id)) continue
    const parent = parents.get(directory.id) ?? null
    const siblings = children.get(parent) ?? []
    siblings.push(directory)
    children.set(parent, siblings)
  }
  const current = items.find(item => item.id === selected)
  const currentGroup = current ? (grouped.has(current.workingDirectoryId) ? current.workingDirectoryId : null) : undefined
  const currentAncestors = new Set()
  for (let key = parents.get(currentGroup); key !== undefined; key = parents.get(key)) currentAncestors.add(key)
  const ancestors = [...currentAncestors].join(",")
  if (selected !== previousSelection.id || currentGroup !== previousSelection.group ||
      selectionVersion !== previousSelection.version || ancestors !== previousSelection.ancestors) {
    setPreviousSelection({ id: selected, group: currentGroup, version: selectionVersion, ancestors })
    if (closed.has(currentGroup) || [...currentAncestors].some(key => closed.has(key))) {
      setClosed(new Set([...closed].filter(key => key !== currentGroup && !currentAncestors.has(key))))
    }
  }
  const rowKeys = []
  // Remember the rendered pages so closing a directory also discards the pages of its descendants.
  const visibleLimits = new Map()
  function renderGroup(directory, depth = 0) {
    const id = directory?.id ?? null
    const key = id ?? "default"
    const rows = preferences.sort(grouped.get(id), key)
    const title = directory?.title ?? defaultLabel
    const menuDirectory = directory ?? (!archivedOnly && rows.length ? { id: null, title } : null)
    const expanded = !closed.has(id)
    const page = expanded ? sessionPage(rows, selected, !archivedOnly, revealed.get(id) ?? SESSION_PAGE_SIZE) : null
    const overflowKey = "overflow:" + key
    rowKeys.push("workspace:" + key)
    if (page) {
      if (page.limit > SESSION_PAGE_SIZE) visibleLimits.set(id, page.limit)
      for (const item of page.rows) rowKeys.push("session:" + item.id)
      if (page.overflow) rowKeys.push(overflowKey)
    }
    const nested = expanded && id ? children.get(id)?.map(child => renderGroup(child, depth + 1)) : null
    const toggle = () => setClosed(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    const menuTarget = (event, point) => {
      if (!menuDirectory) return
      event.preventDefault()
      onMenu(menuDirectory, event.currentTarget, point)
    }
    const containsCurrent = currentGroup === id
    const stamp = Date.parse(directory?.created_at ?? "")
    function dropPosition(event) {
      if (!id || !drag || drag.id === id || parents.get(drag.id) !== parents.get(id)) return null
      const heading = event.currentTarget.firstElementChild?.getBoundingClientRect()
      return heading && event.clientY <= heading.bottom
        ? (event.clientY < heading.top + heading.height / 2 ? "before" : "after")
        : null
    }
    return <div key={key} className={clsx(section.groupSection, drag?.over === id &&
      (drag.half === "before" ? section.workspaceDropBefore : section.workspaceDropAfter))}
      style={{ "--dsh-workspace-indent": `${depth * 16}px` }}
      onDragOver={event => {
        const half = dropPosition(event)
        if (!half) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = "move"
        if (drag.over !== id || drag.half !== half) setDrag({ ...drag, over: id, half })
      }}
      onDrop={event => {
        const half = dropPosition(event)
        if (!half) return
        event.preventDefault()
        event.stopPropagation()
        preferences.move(preferences.sort(directories, "directories"), "directories", drag.id, id, half)
        setDrag(null)
      }}>
      <ProjectRowItem group={{
        key, workspaceId: directory?.id, label: title, cwd: directory?.path,
        createdAt: Number.isFinite(stamp) ? stamp : undefined, expanded, sessionCount: rows.length, containsCurrent,
      }} containsCurrentDescendant={currentAncestors.has(id)}
        useWorkspaceAccess={(_id, action) => !archivedOnly &&
          (action === "workspace/insertBefore" || (action === "session/create" && !!onStart))}
        drag={directory && !archivedOnly ? { start: () => setDrag({ id }), end: () => setDrag(null) } : undefined}
        onToggle={toggle} onCreate={() => void onStart?.(directory)}
        onCreateUngrouped={!directory && !archivedOnly && onStart ? () => void onStart(null) : undefined}
        useContextMenu={() => ({ getTriggerProps: () => ({
          tabIndex: 0,
          onContextMenu(event) { menuTarget(event, { x: event.clientX, y: event.clientY }) },
          onKeyDown(event) {
            if (event.target !== event.currentTarget) return
            if (event.key === "Enter" || event.key === " " ||
                (expanded ? event.key === "ArrowLeft" : event.key === "ArrowRight")) {
              event.preventDefault()
              toggle()
            } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
              const bounds = event.currentTarget.getBoundingClientRect()
              menuTarget(event, { x: bounds.left + 12, y: bounds.bottom })
            }
          },
        }) })}
        useContextMenuTarget={select => select(menu?.directory?.id ? { kind: "workspace", value: { workspaceId: menu.directory.id } } : null)}
        renderFactorySlot={(name, props) => name === "contextMenu.button" && menuDirectory && menuButton(menuDirectory, props.className, props.label)}
        t={(key, args) => key === "group.ungrouped" ? defaultLabel : labels(key, args)} />
      {page?.rows.length > 0 && <div role="group" aria-label={title} className={section.flatList}>
        {page.rows.map(renderRow)}
        <SessionOverflow overflow={page.overflow} rowKey={overflowKey} labels={labels} onChange={limit => {
          setRevealed(current => new Map(current).set(id, limit))
          setUserChanges(value => value + 1)
        }} />
      </div>}
      {nested}
    </div>
  }

  const roots = children.get(null)?.map(directory => renderGroup(directory))
  const defaultGroup = grouped.get(null).length > 0 ? renderGroup(null) : null
  if (visibleLimits.size !== revealed.size || [...visibleLimits].some(([id, limit]) => revealed.get(id) !== limit)) {
    setRevealed(visibleLimits)
  }

  return <HoverCardGroup className={clsx(section.treeBody, styles.directoryGroups)}>
    <AnimatedRows className={section.list} role="tree" label={label} rowKeys={rowKeys}
      ready={ready} resetKey={resetKey + ":" + userChanges}>
      {roots}
      {defaultGroup}
    </AnimatedRows>
  </HoverCardGroup>
}

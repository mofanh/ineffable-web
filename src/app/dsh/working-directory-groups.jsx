import { useState } from "react"
import { clsx } from "clsx"
import { HoverCardGroup } from "@deepseek-ai/dsh-client-ui-primitives/src/HoverCardGroup.tsx"
import { ProjectRowItem } from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import { SessionRows } from "./session-rows"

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
  const [previousSelection, setPreviousSelection] = useState({ id: null, group: undefined, version: -1, ancestors: "" })
  const [drag, setDrag] = useState(null)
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
    if (visible && archivedOnly && !occupied.has(directory.id)) continue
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
  if (visible && (selected !== previousSelection.id || currentGroup !== previousSelection.group ||
      selectionVersion !== previousSelection.version || ancestors !== previousSelection.ancestors)) {
    setPreviousSelection({ id: selected, group: currentGroup, version: selectionVersion, ancestors })
    if (closed.has(currentGroup) || [...currentAncestors].some(key => closed.has(key))) {
      setClosed(new Set([...closed].filter(key => key !== currentGroup && !currentAncestors.has(key))))
    }
  }
  function renderGroup(directory, depth = 0) {
    const id = directory?.id ?? null
    const rows = preferences.sort(grouped.get(id), id ?? "default")
    const title = directory?.title ?? defaultLabel
    const expanded = !closed.has(id)
    const toggle = () => setClosed(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    const menuTarget = (event, point) => {
      if (!directory) return
      event.preventDefault()
      onMenu(directory, event.currentTarget, point)
    }
    const containsCurrent = rows.some(item => item.id === selected)
    const stamp = Date.parse(directory?.created_at ?? "")
    function dropPosition(event) {
      if (!id || !drag || drag.id === id || parents.get(drag.id) !== parents.get(id)) return null
      const heading = event.currentTarget.firstElementChild?.getBoundingClientRect()
      return heading && event.clientY <= heading.bottom
        ? (event.clientY < heading.top + heading.height / 2 ? "before" : "after")
        : null
    }
    return <div key={id ?? "default"} className={clsx(section.groupSection, drag?.over === id &&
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
        key: id ?? "default", workspaceId: directory?.id, label: title, cwd: directory?.path,
        createdAt: Number.isFinite(stamp) ? stamp : undefined, expanded, sessionCount: rows.length, containsCurrent,
      }} containsCurrentDescendant={currentAncestors.has(id)}
        useWorkspaceAccess={(_id, action) => !archivedOnly &&
          (action === "workspace/insertBefore" || (action === "session/create" && !!onStart))}
        drag={directory && !archivedOnly ? { start: () => setDrag({ id }), end: () => setDrag(null) } : undefined}
        onToggle={toggle} onCreate={() => void onStart?.(directory)}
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
        useContextMenuTarget={select => select(menu?.directory ? { kind: "workspace", value: { workspaceId: menu.directory.id } } : null)}
        renderFactorySlot={(name, props) => name === "contextMenu.button" && directory && menuButton(directory, props.className, props.label)}
        t={(key, args) => key === "group.ungrouped" ? defaultLabel : labels(key, args)} />
      {expanded && <>
        <SessionRows items={rows} selected={selected} labels={labels} label={title}
          role="group" ready={ready} resetKey={resetKey} collapse={!archivedOnly} filtering={!visible || !rows.length} renderRow={renderRow} />
        {id && children.get(id)?.map(child => renderGroup(child, depth + 1))}
      </>}
    </div>
  }

  return <div hidden={!visible}>
    <HoverCardGroup className={section.treeBody}>
      <div className={section.list} role="tree" aria-label={label}>
        {children.get(null)?.map(directory => renderGroup(directory))}
        {(!visible || grouped.get(null).length > 0) && renderGroup(null)}
      </div>
    </HoverCardGroup>
  </div>
}

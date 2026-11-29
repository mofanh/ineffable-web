import { useState } from "react"
import { clsx } from "clsx"
import { AnimatedRows } from "@deepseek-ai/dsh-client-ui-primitives/src/AnimatedRows.tsx"
import { HoverCardGroup } from "@deepseek-ai/dsh-client-ui-primitives/src/HoverCardGroup.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import styles from "./sidebar.module.css"

const PAGE_SIZE = 5
const AUTOMATIC_LIMIT = 50

export function SessionRows({ items, selected, labels, label, ready, resetKey, collapse, filtering, renderRow, role = "tree" }) {
  const [revealed, setRevealed] = useState(PAGE_SIZE)
  const [userChanges, setUserChanges] = useState(0)
  if (filtering) return null
  let required = PAGE_SIZE
  if (collapse) {
    items.forEach((item, index) => {
      // A selected conversation or a pinned row stays visible at any position.
      if (item.id === selected || item.pinned || (index < AUTOMATIC_LIMIT && item.runtimeStatus)) {
        required = Math.max(required, index + 1)
      }
    })
  }
  const limit = Math.max(required, revealed)
  if (collapse && limit > revealed) setRevealed(limit)
  const rows = collapse ? items.slice(0, limit) : items
  const hidden = items.length - rows.length
  const canToggle = collapse && items.length > required

  function toggle() {
    setRevealed(hidden === 0 ? required : hidden <= PAGE_SIZE ? Infinity : limit + PAGE_SIZE)
    setUserChanges(value => value + 1)
  }

  return <HoverCardGroup className={clsx(section.treeBody, section.wide)}>
    <AnimatedRows className={clsx(section.list, section.flatList, (role === "group" || canToggle) && styles.sessionRows)}
      role={role} label={label} rowKeys={rows.map(item => "session:" + item.id)}
      ready={ready} resetKey={resetKey + ":" + userChanges}>
      {rows.map(renderRow)}
    </AnimatedRows>
    {canToggle && <button type="button" className={section.sessionOverflowButton} aria-expanded={hidden === 0}
      onClick={toggle}>
      {hidden === 0 ? labels("sessions.collapse") : labels("sessions.expand", { n: hidden })}
    </button>}
  </HoverCardGroup>
}

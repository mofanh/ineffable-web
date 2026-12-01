import { useState } from "react"
import { clsx } from "clsx"
import { AnimatedRows } from "@deepseek-ai/dsh-client-ui-primitives/src/AnimatedRows.tsx"
import { HoverCardGroup } from "@deepseek-ai/dsh-client-ui-primitives/src/HoverCardGroup.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import styles from "./sidebar.module.css"

export const SESSION_PAGE_SIZE = 5
const AUTOMATIC_LIMIT = 50

export function sessionPage(items, selected, collapse, revealed) {
  if (!collapse) return { rows: items, limit: revealed, overflow: null }
  let required = SESSION_PAGE_SIZE
  items.forEach((item, index) => {
    // A selected conversation or a pinned row stays visible at any position.
    if (item.id === selected || item.pinned || (index < AUTOMATIC_LIMIT && item.runtimeStatus)) {
      required = Math.max(required, index + 1)
    }
  })
  const limit = Math.max(required, revealed)
  const rows = items.slice(0, limit)
  const hidden = items.length - rows.length
  const overflow = items.length > required
    ? { hidden, nextLimit: hidden === 0 ? required : hidden <= SESSION_PAGE_SIZE ? Infinity : limit + SESSION_PAGE_SIZE }
    : null
  return { rows, limit, overflow }
}

export function SessionOverflow({ overflow, labels, rowKey, onChange }) {
  if (!overflow) return null
  const { hidden, nextLimit } = overflow
  return <button type="button" className={section.sessionOverflowButton} data-row-key={rowKey} aria-expanded={hidden === 0}
    onClick={() => onChange(nextLimit)}>
    {hidden === 0 ? labels("sessions.collapse") : labels("sessions.expand", { n: hidden })}
  </button>
}

export function SessionRows({ items, selected, labels, label, ready, resetKey, collapse, filtering, renderRow }) {
  const [revealed, setRevealed] = useState(SESSION_PAGE_SIZE)
  const [userChanges, setUserChanges] = useState(0)
  if (filtering) return null
  const { rows, limit, overflow } = sessionPage(items, selected, collapse, revealed)
  if (limit > revealed) setRevealed(limit)

  return <HoverCardGroup className={clsx(section.treeBody, section.wide)}>
    <AnimatedRows className={clsx(section.list, section.flatList, overflow && styles.sessionRows)}
      role="tree" label={label} rowKeys={rows.map(item => "session:" + item.id)}
      ready={ready} resetKey={resetKey + ":" + userChanges}>
      {rows.map(renderRow)}
    </AnimatedRows>
    <SessionOverflow overflow={overflow} labels={labels} onChange={limit => {
      setRevealed(limit)
      setUserChanges(value => value + 1)
    }} />
  </HoverCardGroup>
}

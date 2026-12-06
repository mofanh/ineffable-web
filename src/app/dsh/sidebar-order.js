import { useState } from "react"

export function useSidebarOrder(owner) {
  const storageKey = "ineffable.ui.sidebar.order." + owner
  const [preferences, setPreferences] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "null")
      if (saved && (saved.mode === "manual" || saved.mode === "updated")) {
        return { mode: saved.mode, rows: Object.fromEntries(Object.entries(saved.rows ?? {})
          .filter(([, ids]) => Array.isArray(ids) && ids.every(id => typeof id === "string"))) }
      }
    } catch { /* A missing preference starts with recent activity. */ }
    return { mode: "updated", rows: {} }
  })
  function save(next) {
    setPreferences(next)
    if (owner) window.localStorage.setItem(storageKey, JSON.stringify(next))
  }
  return {
    mode: preferences.mode,
    setMode: mode => save({ ...preferences, mode }),
    sort(items, key) {
      const manual = preferences.mode === "manual" || key === "directories"
      const saved = manual ? preferences.rows[key] ?? [] : []
      const ranks = new Map(saved.map((id, index) => [id, index]))
      return [...items].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) ||
        (ranks.get(a.id) ?? saved.length) - (ranks.get(b.id) ?? saved.length))
    },
    move(items, key, source, target, half) {
      if (source === target) return
      const from = items.find(item => item.id === source)
      const to = items.find(item => item.id === target)
      if (!from || !to || !!from.pinned !== !!to.pinned) return
      const ids = items.filter(item => item.id !== source).map(item => item.id)
      ids.splice(ids.indexOf(target) + (half === "after" ? 1 : 0), 0, source)
      save({ ...preferences, rows: { ...preferences.rows, [key]: ids } })
    },
  }
}

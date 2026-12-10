// Adapted from DeepSeek Harness TodoPanel.tsx. Copyright (c) 2026 DeepSeek, MIT.
// See public/third-party-notices.txt.
import { useState } from "react"
import { useTranslation } from "react-i18next"
import {
  IconChecklistOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  StateDot,
  type StateDotState,
} from "@/app/dsh/document-primitives.js"
import type { TodoItem } from "../api/conversation-planning"
import { useChatScrollBoundary } from "./chat-scroll-boundary"
import css from "./todo-panel.module.css"

const stateDots = {
  completed: "done",
  in_progress: "ongoing",
  pending: "idle",
} satisfies Record<TodoItem["status"], StateDotState>

export function TodoPanel({ runId, items, explanation, initiallyCollapsed = true }: {
  runId: string
  items: readonly TodoItem[]
  explanation?: string
  initiallyCollapsed?: boolean
}) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = useState(initiallyCollapsed)
  const scrollBoundaryRef = useChatScrollBoundary<HTMLUListElement>()
  if (items.length === 0) return null

  const completed = items.filter(item => item.status === "completed").length
  const active = items.filter(item => item.status === "in_progress").length
  const pending = items.length - completed - active
  const progress = [
    completed > 0 ? t("planning.todo.progress.completed", { total: completed }) : null,
    active > 0 ? t("planning.todo.progress.in_progress", { total: active }) : null,
    pending > 0 ? t("planning.todo.progress.pending", { total: pending }) : null,
  ].filter(Boolean).join("\u2002·\u2002")

  return (
    <section className={css.root} data-execution-checklist={runId} aria-label={t("planning.todo.title")}>
      <div className={css.body}>
        <button type="button" className={css.header} aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>
          <span className={css.lead} aria-hidden><IconChecklistOutlineRegular /></span>
          <span className={css.title}>{t("planning.todo.title")}</span>
          <span className={css.progress}>{progress}</span>
          <span className={css.chevron} aria-hidden>
            {collapsed ? <IconChevronUpOutlineRegular /> : <IconChevronDownOutlineRegular />}
          </span>
        </button>
        {!collapsed && <>
          {explanation && <p className={css.explanation} title={explanation}>{explanation}</p>}
          <ul className={css.list} ref={scrollBoundaryRef} data-chat-scroll-region>
            {items.map((item, index) => (
              <li key={`${index}:${item.content}`} className={css.item} data-status={item.status}>
                <span className={css.glyph} role="img" aria-label={t(`planning.todo.status.${item.status}`)}>
                  <StateDot state={stateDots[item.status]} />
                </span>
                <span className={css.content}>{item.content}</span>
              </li>
            ))}
          </ul>
        </>}
      </div>
    </section>
  )
}

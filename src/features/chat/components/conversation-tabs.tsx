import { useRef, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"

const views = ["chat", "trajectory"] as const
type View = (typeof views)[number]

export function ConversationTabs({ active, select }: { active: View; select(view: View): void }) {
  const { t } = useTranslation()
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number
    if (event.key === "ArrowRight") next = (index + 1) % views.length
    else if (event.key === "ArrowLeft") next = (index + views.length - 1) % views.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = views.length - 1
    else return
    event.preventDefault()
    select(views[next])
    tabs.current[next]?.focus()
  }

  return <div role="tablist" aria-label={t("workbench.conversations")} className="conversation-view-tabs">
    {views.map((view, index) => <button
      key={view}
      ref={element => { tabs.current[index] = element }}
      type="button"
      role="tab"
      id={`workbench-${view}-tab`}
      aria-controls={`workbench-${view}-view`}
      aria-selected={active === view}
      tabIndex={active === view ? 0 : -1}
      className="conversation-view-tab"
      onClick={() => select(view)}
      onKeyDown={event => navigate(event, index)}
    >{t(view === "chat" ? "workbench.dialogue" : "workbench.trajectory")}</button>)}
  </div>
}

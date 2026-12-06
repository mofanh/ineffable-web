import { useRef, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { EllipsisIcon } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

const views = ["chat", "trajectory"] as const

export function ConversationTabs({ active, extras = [], select }: {
  active: string
  extras?: readonly { id: string; label: string }[]
  select(view: string): void
}) {
  const { t } = useTranslation()
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const pluginActive = active !== "chat" && active !== "trajectory"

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

  return <div className="conversation-view-tabs">
    <div role="tablist" aria-label={t("workbench.conversations")} className="conversation-view-tablist">
      {views.map((view, index) => <button
      key={view}
      ref={element => { tabs.current[index] = element }}
      type="button"
      role="tab"
      id={`workbench-${view}-tab`}
      aria-controls={`workbench-${view}-view`}
      aria-selected={active === view}
      tabIndex={active === view || (view === "chat" && pluginActive) ? 0 : -1}
      className="conversation-view-tab"
      onClick={() => select(view)}
      onKeyDown={event => navigate(event, index)}
      >{t(view === "chat" ? "workbench.dialogue" : "workbench.trajectory")}</button>)}
    </div>
    {!!extras.length && <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="conversation-header-action conversation-more-views"
          aria-label={t("workbench.moreViews")} data-active={pluginActive || undefined}>
          <EllipsisIcon aria-hidden="true" size={15} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {extras.map(view => <DropdownMenuCheckboxItem key={view.id} checked={active === view.id}
          onSelect={() => select(view.id)}>{view.label}</DropdownMenuCheckboxItem>)}
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>
}

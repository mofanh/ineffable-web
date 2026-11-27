import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { clsx } from "clsx"
import { useTranslation } from "react-i18next"
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import { Tooltip } from "@deepseek-ai/dsh-client-ui-primitives/src/Tooltip.tsx"
import {
  IconArchiveCheckOutlineRegular, IconArchiveOffOutlineRegular, IconCloseFillRegular,
  IconRefreshOutlineRegular, IconSearchOutlineRegular, IconSlidersTwoOutlineRegular,
} from "@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"

export function SessionSearchHeader({ title, labels, expanded, onExpand, onClose, query, onQuery, onFirst, onOpenFirst, archived, onViewChange, onRefresh }) {
  const { t } = useTranslation()
  const [optionsOpen, setOptionsOpen] = useState(false)
  const searchLabel = t("chat.header.search")
  const optionsLabel = labels("viewOptions.label")
  const field = useRef(null)
  const button = useRef(null)
  const search = useRef(null)
  useLayoutEffect(() => {
    if (expanded) field.current?.focus({ preventScroll: true })
  }, [expanded])
  useEffect(() => {
    if (!expanded || query.trim()) return
    const outside = event => {
      if (event.target instanceof Node && !search.current?.contains(event.target)) onClose()
    }
    document.addEventListener("click", outside)
    return () => document.removeEventListener("click", outside)
  }, [expanded, query, onClose])
  function dismiss() {
    onClose()
    button.current?.focus({ preventScroll: true })
  }
  return <div className={clsx(section.sectionHeader, section.searchSpacingMotion)} data-sidebar-workspace-header="">
    <span className={clsx(section.sectionLabel, section.wide, expanded && section.sectionLabelHidden)} aria-hidden={expanded}>{title}</span>
    <div className={clsx(section.searchSlot, expanded && section.searchSlotExpanded)}>
      <div ref={search} className={clsx(section.search, expanded && section.searchExpanded)} onKeyDown={event => {
        if (expanded && event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.stopPropagation()
          dismiss()
        }
      }}>
        <Tooltip label={searchLabel} side="bottom" delayMs={500} disabled={expanded} portal>
          <button type="button" ref={button} className={section.searchButton} aria-label={searchLabel} aria-expanded={expanded}
            onClick={() => { if (expanded) field.current?.focus({ preventScroll: true }); else onExpand() }}>
            <IconSearchOutlineRegular size={expanded ? 11 : 14} />
          </button>
        </Tooltip>
        <input ref={field} type="text" role="searchbox" className={section.searchInput} value={query} maxLength={200}
          disabled={!expanded} aria-hidden={!expanded} aria-label={searchLabel} placeholder={searchLabel}
          onChange={event => onQuery(event.target.value)} onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === "ArrowDown") { event.preventDefault(); onFirst() }
            if (event.key === "Enter" && query.trim()) { event.preventDefault(); onOpenFirst() }
          }} />
        {expanded && <button type="button" className={section.clearButton} aria-label={labels("search.clear")} onClick={dismiss}><IconCloseFillRegular /></button>}
      </div>
    </div>
    <div className={clsx(section.headerActions, expanded && section.headerActionsHidden)} inert={expanded} aria-hidden={expanded}>
      <Menu open={optionsOpen} onClose={() => setOptionsOpen(false)} portal autoFocus align="end" listClassName={section.viewOptionsMenu}
        selectedId={archived ? "archived" : "active"} items={[
          { id: "active", label: labels("viewOptions.hideArchived"), icon: <IconArchiveOffOutlineRegular /> },
          { id: "archived", label: labels("viewOptions.onlyArchived"), icon: <IconArchiveCheckOutlineRegular /> },
          { type: "separator", id: "divider" },
          { id: "refresh", label: t("common.refresh"), icon: <IconRefreshOutlineRegular /> },
        ]} onSelect={id => {
          setOptionsOpen(false)
          if (id === "refresh") onRefresh()
          else onViewChange(id === "archived")
        }} anchor={
          <Tooltip label={optionsLabel} side="bottom" delayMs={500} disabled={optionsOpen} portal>
            <button type="button" className={section.iconButton} aria-label={optionsLabel}
              aria-haspopup="menu" aria-expanded={optionsOpen} onClick={() => setOptionsOpen(!optionsOpen)}>
              <IconSlidersTwoOutlineRegular size={16} />
            </button>
          </Tooltip>
        } />
    </div>
  </div>
}

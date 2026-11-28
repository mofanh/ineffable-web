import { memo, useEffect, useEffectEvent, useMemo, useState, type RefObject } from "react"
import { ChevronsUpIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { conversationTurnAnchors } from "../model/conversation-turns"
import { chatEntryIdentity, type ChatEntry } from "../gateway-chat-types"

export const ConversationTurnRail = memo(function ConversationTurnRail({
  entries, viewport, hasEarlier, loading, onEarlier, onJump,
}: {
  entries: readonly ChatEntry[]
  viewport: RefObject<HTMLDivElement | null>
  hasEarlier: boolean
  loading: boolean
  onEarlier: () => unknown
  onJump: (key: string) => void
}) {
  const { t } = useTranslation()
  const turns = useMemo(() => conversationTurnAnchors(entries), [entries])
  const rowTurns = useMemo(() => {
    const starts = new Set(turns.map(turn => turn.key))
    const rows = new Map<string, string>()
    let active: string | undefined
    for (const entry of entries) {
      const row = chatEntryIdentity(entry)
      if (starts.has(row)) active = row
      if (active) rows.set(row, active)
    }
    return rows
  }, [entries, turns])
  const [reading, setReading] = useState<string | undefined>()
  const measure = useEffectEvent((scroller: HTMLDivElement) => {
    const top = scroller.getBoundingClientRect().top
    const row = [...scroller.querySelectorAll<HTMLElement>("[data-chat-entry-role][data-chat-row-key]")]
      .find(element => element.getBoundingClientRect().bottom > top + 1)
    setReading(row && rowTurns.get(row.dataset.chatRowKey ?? ""))
  })

  useEffect(() => {
    const node = viewport.current
    if (!node) return
    let frame = 0
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        measure(node)
      })
    }
    schedule()
    node.addEventListener("scroll", schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(node)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      node.removeEventListener("scroll", schedule)
    }
  }, [viewport, turns.length])

  if (turns.length < 2 && !hasEarlier) return null
  return <nav aria-label={t("chat.turnRail.label")} className="conversation-turn-rail">
    {hasEarlier && <button type="button" className="conversation-turn-earlier" disabled={loading}
      aria-label={t("chat.turnRail.earlier")} title={t("chat.turnRail.earlier")} onClick={() => onEarlier()}>
      <ChevronsUpIcon size={13} aria-hidden="true" />
    </button>}
    {turns.map((turn, index) => {
      const label = t("chat.turnRail.jump", { number: index + 1 })
      return <Tooltip key={turn.key}>
        <TooltipTrigger asChild>
          <button type="button" aria-label={turn.preview ? label + " · " + turn.preview : label}
            aria-current={reading === turn.key ? "location" : undefined} className="conversation-turn-mark"
            onClick={() => onJump(turn.key)} />
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6} className="max-w-64 whitespace-normal">
          {turn.preview || label}
        </TooltipContent>
      </Tooltip>
    })}
  </nav>
})

import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react"
import { ChevronsUpIcon } from "lucide-react"
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual"
import { useTranslation } from "react-i18next"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { conversationTurnAnchors, turnPreview } from "../model/conversation-turns"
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
  const indexes = useMemo(() => new Map(turns.map((turn, index) => [turn.key, index])), [turns])
  const rowTurns = useMemo(() => {
    const rows = new Map<string, string>()
    let active: string | undefined
    for (const entry of entries) {
      const row = chatEntryIdentity(entry)
      if (indexes.has(row)) active = row
      if (active) rows.set(row, active)
    }
    return rows
  }, [entries, indexes])
  const markers = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<string | null>(null)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const focusedIndex = focusedKey ? indexes.get(focusedKey) : undefined
  const getTurnKey = useCallback((index: number) => turns[index].key, [turns])
  const rangeExtractor = useCallback((range: Range) => {
    const visible = defaultRangeExtractor(range)
    return focusedIndex !== undefined && !visible.includes(focusedIndex)
      ? [...visible, focusedIndex].sort((a, b) => a - b)
      : visible
  }, [focusedIndex])
  const virtualizer = useVirtualizer({
    count: turns.length,
    getScrollElement: () => markers.current,
    getItemKey: getTurnKey,
    estimateSize: () => 12,
    rangeExtractor,
    overscan: 4,
  })
  const visibleMarks = virtualizer.getVirtualItems()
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

  const readingIndex = reading ? indexes.get(reading) : undefined
  useLayoutEffect(() => {
    if (readingIndex !== undefined) virtualizer.scrollToIndex(readingIndex, { align: "auto" })
  }, [readingIndex, virtualizer])

  function focusIndex(index: number) {
    const button = markers.current?.querySelector<HTMLButtonElement>(`[data-turn-mark="${index}"]`)
    if (!button) return false
    button.focus({ preventScroll: true })
    return true
  }
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return
    const index = indexes.get(pendingFocus.current)
    if (index === undefined || focusIndex(index)) pendingFocus.current = null
  }, [indexes, visibleMarks])

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (focusedIndex === undefined) return
    let next: number
    switch (event.key) {
      case "ArrowUp": next = Math.max(0, focusedIndex - 1); break
      case "ArrowDown": next = Math.min(turns.length - 1, focusedIndex + 1); break
      case "Home": next = 0; break
      case "End": next = turns.length - 1; break
      default: return
    }
    event.preventDefault()
    virtualizer.scrollToIndex(next, { align: "auto" })
    if (!focusIndex(next)) pendingFocus.current = turns[next].key
  }

  if (turns.length < 2 && !hasEarlier) return null
  return <nav aria-label={t("chat.turnRail.label")} className="conversation-turn-rail">
    {hasEarlier && <button type="button" className="conversation-turn-earlier" disabled={loading}
      aria-label={t("chat.turnRail.earlier")} title={t("chat.turnRail.earlier")} onClick={() => onEarlier()}>
      <ChevronsUpIcon size={13} aria-hidden="true" />
    </button>}
    <div ref={markers} className="conversation-turn-marks" onKeyDown={navigate}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocusedKey(null)
          pendingFocus.current = null
        }
      }}>
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {visibleMarks.map(mark => {
          const turn = turns[mark.index]
          const label = t("chat.turnRail.jump", { number: mark.index + 1 })
          const preview = turnPreview(turn.content, t("chat.composer.skillReference"))
          return <Tooltip key={turn.key}>
            <TooltipTrigger asChild>
              <button type="button" aria-label={preview ? label + " · " + preview : label}
                data-turn-mark={mark.index} style={{ top: mark.start }} onFocus={() => setFocusedKey(turn.key)}
                aria-current={reading === turn.key ? "location" : undefined} className="conversation-turn-mark"
                onClick={() => onJump(turn.key)} />
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={6} className="max-w-64 whitespace-normal">
              {preview || label}
            </TooltipContent>
          </Tooltip>
        })}
      </div>
    </div>
  </nav>
})

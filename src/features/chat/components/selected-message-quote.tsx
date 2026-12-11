import { useEffect, useRef, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { QuoteIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

type SelectedText = { text: string; range: Range; top: number; left: number }
const messageRow = '[data-chat-entry-role="assistant"], [data-chat-entry-role="user"]'

function nearestMessage(node: Node | null) {
  return (node instanceof Element ? node : node?.parentElement)?.closest(messageRow)
}

function readMessageSelection(viewport: HTMLDivElement | null) {
  const selection = viewport?.ownerDocument.getSelection()
  if (!viewport || !selection?.rangeCount || selection.isCollapsed) return
  const row = nearestMessage(selection.anchorNode)
  if (row && viewport.contains(row) && row === nearestMessage(selection.focusNode)) return selection
}

function sameRange(previous: Range | undefined, current: Range) {
  return previous?.startContainer === current.startContainer && previous.startOffset === current.startOffset &&
    previous.endContainer === current.endContainer && previous.endOffset === current.endOffset
}

export function SelectedMessageQuote({ viewport, onQuote }: {
  viewport: RefObject<HTMLDivElement | null>
  onQuote(text: string): void
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<SelectedText>()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!viewport.current) return
    const scroll = viewport.current
    const listeners = new AbortController()
    const { signal } = listeners
    const capture = { capture: true, signal }
    let frame = 0
    let selectingPointer: number | null = null
    let dismissedRange: Range | undefined

    function dismiss() {
      cancelAnimationFrame(frame)
      // Preserve the browser selection for copying without reopening its quote button.
      const range = readMessageSelection(scroll)?.getRangeAt(0)
      if (!range || !sameRange(dismissedRange, range)) dismissedRange = range?.cloneRange()
      setSelected(undefined)
    }
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const selection = readMessageSelection(scroll)
        const range = selection?.getRangeAt(0)
        if (range && sameRange(dismissedRange, range)) return
        dismissedRange = undefined
        if (!selection || !range || selectingPointer !== null) { setSelected(undefined); return }
        const text = selection.toString().trim()
        if (!text || text.length > 16000) { setSelected(undefined); return }
        const rect = range.getBoundingClientRect()
        const bounds = scroll.getBoundingClientRect()
        if (!rect.width || !rect.height || rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
          setSelected(undefined)
          return
        }
        setSelected({
          text,
          range: range.cloneRange(),
          top: Math.max(bounds.top + 4, rect.top - 34),
          left: Math.max(6, Math.min(rect.left, window.innerWidth - 140)),
        })
      })
    }
    function insideButton(event: Event) {
      return event.target instanceof Node && button.current?.contains(event.target)
    }
    function pointerDown(event: PointerEvent) {
      if (insideButton(event)) return
      dismiss()
      if (event.isPrimary && event.button === 0 && event.pointerType !== "touch" &&
        event.target instanceof Node && scroll.contains(event.target)) selectingPointer = event.pointerId
    }
    function pointerUp(event: PointerEvent) {
      if (selectingPointer !== event.pointerId) return
      selectingPointer = null
      update()
    }
    function cancel() {
      selectingPointer = null
      dismiss()
    }
    document.addEventListener("selectionchange", update, { signal })
    document.addEventListener("pointerdown", pointerDown, capture)
    document.addEventListener("pointerup", pointerUp, capture)
    document.addEventListener("pointercancel", event => {
      if (selectingPointer === event.pointerId) cancel()
    }, capture)
    document.addEventListener("focusin", event => { if (!insideButton(event)) dismiss() }, capture)
    document.addEventListener("scroll", event => {
      if (selectingPointer === null && event.target instanceof Node &&
        (scroll.contains(event.target) || event.target.contains(scroll))) dismiss()
    }, capture)
    document.addEventListener("keydown", event => { if (event.key === "Escape") cancel() }, capture)
    window.addEventListener("resize", dismiss, { signal })
    window.addEventListener("blur", cancel, { signal })
    return () => {
      listeners.abort()
      cancelAnimationFrame(frame)
    }
  }, [viewport])
  if (!selected) return null
  return createPortal(<Button ref={button} type="button" size="sm" variant="outline"
    className="fixed z-30 h-8 gap-1.5 shadow-sm transition-colors" style={{ top: selected.top, left: selected.left }}
    onPointerDown={event => event.preventDefault()}
    onClick={() => {
      setSelected(undefined)
      const selection = readMessageSelection(viewport.current)
      if (!selection || !sameRange(selected.range, selection.getRangeAt(0)) || selection.toString().trim() !== selected.text) return
      selection.removeAllRanges()
      onQuote(selected.text)
    }}><QuoteIcon size={14} aria-hidden="true" />{t("chatSelection.quote")}</Button>, document.body)
}

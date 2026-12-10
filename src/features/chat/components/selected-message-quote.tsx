import { useEffect, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { QuoteIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

type SelectedText = { text: string; row: Element; top: number; left: number }
const messageRow = '[data-chat-entry-role="assistant"], [data-chat-entry-role="user"]'

function nearestMessage(node: Node | null) {
  return (node instanceof Element ? node : node?.parentElement)?.closest(messageRow)
}

export function SelectedMessageQuote({ viewport, onQuote }: {
  viewport: RefObject<HTMLDivElement | null>
  onQuote(text: string): void
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<SelectedText>()
  useEffect(() => {
    let frame = 0
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const selection = window.getSelection()
        const row = nearestMessage(selection?.anchorNode ?? null)
        if (!row || !viewport.current?.contains(row) || !selection?.rangeCount || selection.isCollapsed
          || row !== nearestMessage(selection.focusNode)) { setSelected(undefined); return }
        const text = selection.toString().trim()
        if (!text || text.length > 16000) { setSelected(undefined); return }
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        const scroll = viewport.current.getBoundingClientRect()
        if (rect.bottom < scroll.top || rect.top > scroll.bottom) { setSelected(undefined); return }
        setSelected({ text, row, top: Math.max(scroll.top + 4, rect.top - 34), left: Math.max(6, Math.min(rect.left, window.innerWidth - 140)) })
      })
    }
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") setSelected(undefined)
    }
    const scroll = viewport.current
    document.addEventListener("selectionchange", update)
    scroll?.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    window.addEventListener("keydown", dismiss)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("selectionchange", update)
      scroll?.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
      window.removeEventListener("keydown", dismiss)
    }
  }, [viewport])
  if (!selected) return null
  return createPortal(<Button type="button" size="sm" variant="outline"
    className="fixed z-30 h-8 gap-1.5 shadow-sm" style={{ top: selected.top, left: selected.left }}
    onPointerDown={event => event.preventDefault()}
    onClick={() => {
      if (viewport.current?.contains(selected.row)) onQuote(selected.text)
      window.getSelection()?.removeAllRanges()
      setSelected(undefined)
    }}><QuoteIcon size={14} aria-hidden="true" />{t("chatSelection.quote")}</Button>, document.body)
}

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

const ignored = "button:not([data-message-link]), summary, svg, [aria-hidden=true], .chat-code-header, [hidden]"
const source = "[data-user-message-text] p, .chat-markdown:not([data-streaming])"

function sourceElement(node: Node) {
  return node instanceof Element ? node : node.parentElement
}

function sourceOf(node: Node) {
  const element = sourceElement(node)
  return element && !element.closest(ignored) ? element.closest(source) : null
}

// A browser selection can span highlighted tokens, Markdown fragments, a
// code toolbar or several table cells. Read only the selected body nodes.
function quoteText(range: Range) {
  const body = sourceOf(range.startContainer)
  if (!body || body !== sourceOf(range.endContainer)) return ""
  if (sourceElement(range.startContainer)?.closest("pre")?.contains(range.endContainer)) {
    return range.toString().replace(/^\n+|\n+$/g, "")
  }
  const parts: string[] = []
  function newline() {
    if (parts.length && !parts.at(-1)?.endsWith("\n")) parts.push("\n")
  }
  function append(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent
      if (value && !(value === "\n" && parts.at(-1)?.endsWith("\n") && node.parentElement?.closest("pre") == null)) parts.push(value)
      return
    }
    if (!(node instanceof Element) || node.matches(ignored)) return
    if (node.matches("br")) { parts.push("\n"); return }
    if (node.matches("pre")) {
      newline()
      parts.push(node.textContent ?? "")
      newline()
      return
    }
    const block = node.matches("p, li, h1, h2, h3, h4, h5, h6, tr, div, blockquote")
    if (block) newline()
    if (node.matches("th, td") && node.previousElementSibling) parts.push("\t")
    for (const child of node.childNodes) append(child)
    if (block) newline()
  }
  const fragment = range.cloneContents()
  // Markdown renderers insert formatting whitespace between table elements.
  for (const element of fragment.querySelectorAll("table, thead, tbody, tr, ul, ol")) {
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim()) child.remove()
    }
  }
  for (const node of fragment.childNodes) append(node)
  return parts.join("").replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "")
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
  onQuote(text: string): boolean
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
    let extending = false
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
        if (!selection || !range || extending || selectingPointer !== null) { setSelected(undefined); return }
        const text = quoteText(range)
        if (!text.trim()) { setSelected(undefined); return }
        const rect = range.getBoundingClientRect()
        const bounds = scroll.getBoundingClientRect()
        if (!rect.width || !rect.height || rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
          setSelected(undefined)
          return
        }
        setSelected({
          text,
          range: range.cloneRange(),
          top: rect.top >= bounds.top + 36 ? rect.top - 34 : Math.min(bounds.bottom - 36, rect.bottom + 4),
          left: Math.max(6, Math.min(rect.left, window.innerWidth - (text.length > 16000 ? 340 : 190))),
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
      extending = false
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
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") cancel()
      if (event.shiftKey && /^(Arrow|Home|End|Page)/.test(event.key)) {
        extending = true
        setSelected(undefined)
      }
    }, capture)
    document.addEventListener("keyup", event => {
      if (extending && !event.shiftKey) { extending = false; update() }
    }, capture)
    window.addEventListener("resize", dismiss, { signal })
    window.addEventListener("blur", cancel, { signal })
    return () => {
      listeners.abort()
      cancelAnimationFrame(frame)
    }
  }, [viewport])
  if (!selected) return null
  const tooLong = selected.text.length > 16000
  return createPortal(<Button disabled={tooLong} ref={button} type="button" size="sm" variant="outline"
    className="fixed z-30 h-8 gap-1.5 shadow-sm transition-colors" style={{ top: selected.top, left: selected.left }}
    onPointerDown={event => event.preventDefault()}
    onClick={() => {
      setSelected(undefined)
      const selection = readMessageSelection(viewport.current)
      if (!selection || !sameRange(selected.range, selection.getRangeAt(0)) || tooLong || quoteText(selection.getRangeAt(0)) !== selected.text) return
      if (onQuote(selected.text)) selection.removeAllRanges()
    }}><QuoteIcon size={14} aria-hidden="true" />{t(tooLong ? "chatSelection.tooLong" : "chatSelection.quote")}</Button>, document.body)
}

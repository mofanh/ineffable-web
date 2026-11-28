import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from "react"
import { useTranslation } from "react-i18next"

const preferenceKey = "ineffable.chat.readingWidth"
const minimumWidth = 640

function readWidth() {
  try {
    const width = Number(localStorage.getItem(preferenceKey))
    return Number.isFinite(width) && width > 0 ? width : null
  } catch {
    return null
  }
}

function showWidth(container: HTMLElement, width: number | null) {
  if (width === null) container.style.removeProperty("--chat-preferred-width")
  else container.style.setProperty("--chat-preferred-width", `${width}px`)
}

function readingWidth(container: HTMLElement) {
  return parseFloat(getComputedStyle(container).getPropertyValue("--chat-reading-width"))
}

type Drag = {
  handle: HTMLDivElement
  pointer: number
  origin: number
  applied: number
  latest: number
  width: number
  direction: number
  frame: number | null
}

export function ConversationReadingWidth({ container, active, viewport }: {
  container: HTMLDivElement | null
  active: boolean
  viewport: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const savedWidth = useRef<number | null>(null)
  const dragging = useRef<Drag | null>(null)

  useLayoutEffect(() => {
    if (!container) return
    savedWidth.current = readWidth()
    showWidth(container, savedWidth.current)
    return () => showWidth(container, null)
  }, [container])

  useLayoutEffect(() => {
    if (!container || !active) return
    const message = container.querySelector("[data-chat-reading-message]")
    if (!message) return
    const updateControls = () => {
      const value = String(Math.round(message.getBoundingClientRect().width))
      const limit = getComputedStyle(container).getPropertyValue("--chat-drag-width-limit")
      for (const handle of message.querySelectorAll("[data-chat-width-handle]")) {
        handle.setAttribute("aria-valuenow", value)
        handle.setAttribute("aria-valuemax", String(Math.round(parseFloat(limit))))
      }
    }
    const observer = new ResizeObserver(updateControls)
    updateControls()
    observer.observe(message)
    observer.observe(container)
    return () => {
      observer.disconnect()
      const drag = dragging.current
      if (!drag) return
      if (drag.frame !== null) cancelAnimationFrame(drag.frame)
      dragging.current = null
      showWidth(container, savedWidth.current)
    }
  }, [active, container])

  if (!active || !container) return null
  const target = container
  const commit = (requested: number | null) => {
    showWidth(target, requested)
    const width = requested === null ? null : readingWidth(target)
    savedWidth.current = width
    showWidth(target, width)
    try {
      if (width === null) localStorage.removeItem(preferenceKey)
      else localStorage.setItem(preferenceKey, String(width))
    } catch {
      // The width still applies when the browser blocks persistence.
    }
  }
  const applyDrag = (drag: Drag) => {
    const travel = (drag.latest - drag.applied) * drag.direction
    if (travel === 0) return
    const scroll = viewport.current
    const inset = scroll ? parseFloat(getComputedStyle(scroll).paddingInlineEnd) : 0
    drag.width += travel * (inset > 0 ? 1 : 2)
    drag.applied = drag.latest
    showWidth(target, drag.width)
  }
  const endDrag = (event: PointerEvent<HTMLDivElement>, completed: boolean) => {
    const drag = dragging.current
    if (!drag || drag.pointer !== event.pointerId) return
    dragging.current = null
    drag.handle.removeAttribute("data-dragging")
    if (drag.frame !== null) cancelAnimationFrame(drag.frame)
    if (completed && event.clientX !== drag.origin) {
      drag.latest = event.clientX
      applyDrag(drag)
      commit(drag.width)
    } else {
      showWidth(target, savedWidth.current)
    }
  }

  return (["start", "end"] as const).map(side => {
    const direction = side === "end" ? 1 : -1
    return <div key={side} className="chat-width-handle" data-chat-width-handle={side}
      role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t("chat.messages.resizeConversation")}
      aria-valuemin={minimumWidth} title={t("chat.messages.resizeConversation")}
      onPointerDown={event => {
        if (event.button !== 0 || dragging.current) return
        const handle = event.currentTarget
        const width = readingWidth(target)
        if (!width) return
        event.preventDefault()
        handle.setPointerCapture(event.pointerId)
        handle.setAttribute("data-dragging", "")
        dragging.current = {
          handle, pointer: event.pointerId, origin: event.clientX, applied: event.clientX,
          latest: event.clientX, width, direction, frame: null,
        }
      }}
      onPointerMove={event => {
        const drag = dragging.current
        if (!drag || drag.pointer !== event.pointerId) return
        drag.latest = event.clientX
        if (drag.frame !== null) return
        drag.frame = requestAnimationFrame(() => {
          drag.frame = null
          applyDrag(drag)
        })
      }}
      onPointerUp={event => endDrag(event, true)}
      onPointerCancel={event => endDrag(event, false)}
      onLostPointerCapture={event => endDrag(event, false)}
      onDoubleClick={() => commit(null)}
      onKeyDown={event => {
        if (event.key === "Home") {
          event.preventDefault()
          commit(null)
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault()
          commit(readingWidth(target) + (event.key === "ArrowRight" ? 16 : -16) * direction)
        }
      }} />
  })
}

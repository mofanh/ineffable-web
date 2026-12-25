import { ExpandIcon } from "lucide-react"
import { Fragment, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { QuotePreview } from "@/app/dsh/document-primitives.js"
import { messageQuotes } from "@/lib/message-quotes"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"

export function QuoteChip({ text, remove, labels }: {
  text: string
  remove?: () => void
  labels: { remove: string; view: string }
}) {
  const [open, setOpen] = useState(false)
  const returnFocus = useRef(false)
  const anchor = useRef<HTMLSpanElement>(null)
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverAnchor asChild>
      <span ref={anchor} className="chat-quote-anchor" data-chat-quote=""
        onClick={event => {
          if ((event.target as HTMLElement).closest("button")) return
          event.stopPropagation()
          setOpen(!open)
        }}>
        <QuotePreview text={text} removal={remove ? { label: labels.remove, onRemove: remove } : undefined} />
        <button type="button" className="sr-only focus:not-sr-only" aria-label={labels.view}
          aria-expanded={open} onKeyDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); setOpen(!open) }}><ExpandIcon size={14} aria-hidden /></button>
      </span>
    </PopoverAnchor>
    {open && <PopoverContent aria-label={labels.view} className="max-h-[45dvh] w-fit max-w-[min(90vw,32rem)] overflow-auto whitespace-pre-wrap break-words text-sm"
      onEscapeKeyDown={() => { returnFocus.current = true }}
      onCloseAutoFocus={event => {
        event.preventDefault()
        const escape = returnFocus.current
        returnFocus.current = false
        const current = document.activeElement
        if (!escape || !anchor.current?.isConnected ||
            (current && current !== document.body && !(event.currentTarget as HTMLElement).contains(current))) return
        const target = anchor.current.closest<HTMLElement>('[data-slot="input-group-control"]') ??
          anchor.current.querySelector<HTMLButtonElement>("button[aria-expanded]")
        target?.focus({ preventScroll: true })
      }}
      data-chat-quote-detail="" onKeyDown={event => event.stopPropagation()}>{text}</PopoverContent>}
  </Popover>
}

export function QuotedText({ text, render = value => value }: {
  text: string; render?: (value: string) => ReactNode
}) {
  const { t } = useTranslation()
  const quotes = messageQuotes(text)
  if (!quotes.length) return render(text)
  const labels = { view: t("chatSelection.view"), remove: t("chatSelection.remove") }
  let offset = 0
  const children: ReactNode[] = []
  for (const quote of quotes) {
    const before = text.slice(offset, quote.from)
    // Between two quotes the same text span touches both boundaries.
    const gap = offset ? before.replace(/^\r?\n(?:\r?\n)?/, " ") : before
    children.push(<Fragment key={quote.from}>
      {render(gap.replace(/\r?\n(?:\r?\n)?$/, " "))}
      <QuoteChip text={quote.text} labels={labels} />
    </Fragment>)
    offset = quote.to
  }
  return <>{children}{render(text.slice(offset).replace(/^\r?\n(?:\r?\n)?/, " "))}</>
}

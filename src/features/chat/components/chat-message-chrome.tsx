import { useEffect, useRef, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { getCurrentLocale } from "@/lib/i18n/i18n"

const clockOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const
const dateOptions = { month: "short", day: "numeric" } as const

function parseTimestamp(value?: string | null) {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function localMidnight(date: Date) {
  const day = new Date(date)
  return day.setHours(0, 0, 0, 0)
}

export function useMessageDay() {
  const [today, setToday] = useState(() => localMidnight(new Date()))
  useEffect(() => {
    let timer: number
    function scheduleMidnight() {
      const next = new Date()
      next.setHours(24, 0, 0, 0)
      timer = window.setTimeout(() => {
        setToday(localMidnight(new Date()))
        scheduleMidnight()
      }, Math.max(1, next.getTime() - Date.now()))
    }
    scheduleMidnight()
    return () => window.clearTimeout(timer)
  }, [])
  return today
}

export function formatCompletionTime(value?: string | null) {
  return parseTimestamp(value)?.toLocaleString(getCurrentLocale(), {
    ...dateOptions,
    year: "numeric",
    ...clockOptions,
  }) ?? null
}

export function MessageTime({ value, today, showDate = false }: {
  value?: string | null
  today: number
  showDate?: boolean
}) {
  const { i18n } = useTranslation()
  const date = parseTimestamp(value)
  if (!date) return null

  const locale = i18n.resolvedLanguage
  const clock = date.toLocaleTimeString(locale, clockOptions)
  const fullDate = date.toLocaleDateString(locale, { ...dateOptions, year: "numeric" })
  const dateLabel = date.getFullYear() === new Date(today).getFullYear()
    ? date.toLocaleDateString(locale, dateOptions)
    : fullDate
  const label = !showDate && localMidnight(date) === today ? clock : `${dateLabel} ${clock}`
  return <time className="chat-message-clock" dateTime={value ?? undefined} title={`${fullDate} ${clock}`}>{label}</time>
}

export function CopyAnswerButton({ text }: { text: string }) {
  const { t } = useTranslation()
  const [copiedText, setCopiedText] = useState<string | null>(null)
  const copyRequest = useRef<{ resetTimer?: number } | null>(null)
  useEffect(() => () => {
    window.clearTimeout(copyRequest.current?.resetTimer)
    copyRequest.current = null
  }, [])

  async function copy() {
    if (copyRequest.current) return
    const request: { resetTimer?: number } = {}
    copyRequest.current = request
    const ok = await copyTextToClipboard(text, { showSuccess: false })
    if (copyRequest.current !== request) return
    if (!ok) {
      copyRequest.current = null
      return
    }
    setCopiedText(text)
    request.resetTimer = window.setTimeout(() => {
      copyRequest.current = null
      setCopiedText(null)
    }, 1000)
  }

  const copied = copiedText === text
  const label = t(copied ? "presentation.copied" : "presentation.copy")
  const Icon = copied ? CheckIcon : CopyIcon
  return <>
    <Button type="button" variant="ghost" size="icon-sm" className="chat-answer-action"
      aria-label={label} title={label} onClick={copy}>
      <Icon className="size-4" aria-hidden="true" />
    </Button>
    <span className="sr-only" role="status">{copied ? label : ""}</span>
  </>
}

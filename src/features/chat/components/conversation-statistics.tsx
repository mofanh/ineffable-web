import { memo, type CSSProperties, type ReactNode } from "react"
import { DatabaseIcon, GaugeIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ConversationTokenReading, ConversationUsageStatistics } from "@/lib/api/api-client"
import "./chat-conversation-presentation.css"

function tokens(value: number, locale: string, compact = false) {
  if (!compact || value < 1_000) return value.toLocaleString(locale)
  const scale = value < 1_000_000 ? 1_000 : 1_000_000
  const count = (value / scale).toLocaleString(locale, { maximumFractionDigits: 1 })
  return count + (scale === 1_000 ? "K" : "M")
}

function Metric({ id, icon, label, title, children }: {
  id: string; icon: ReactNode; label: string; title: string; children: ReactNode
}) {
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" data-composer-stat={id} className="conversation-statistic" title={title} aria-label={`${title} ${label}`}>
        {icon}
        <span>{label}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" sideOffset={8} aria-label={title}
      className="w-60 max-w-[calc(100vw-2rem)] p-3 text-xs">
      <h3 className="mb-2 font-medium">{title}</h3>
      {children}
    </PopoverContent>
  </Popover>
}

export const ConversationStatisticsDock = memo(function ConversationStatisticsDock({ statistics }: {
  statistics: ConversationUsageStatistics | null
}) {
  const { t, i18n } = useTranslation()
  if (!statistics || statistics.steps <= 0) return <div className="conversation-statistics" aria-hidden="true" />

  const locale = i18n.resolvedLanguage
  const rate = statistics.average_output_tokens_per_second
  const speed = typeof rate === "number" && Number.isFinite(rate) && rate >= 0
    ? t("chat.statistics.speed", { count: Math.round(rate) }) : null
  const counts = t("chat.statistics.counts", { rounds: statistics.rounds, steps: statistics.steps })
  const context = statistics.context
  const pressure = context && Number.isSafeInteger(context.input_tokens) && Number.isSafeInteger(context.window_tokens) &&
      context.input_tokens > 0 && context.window_tokens > 0
    ? Math.min(100, Math.round(context.input_tokens * 100 / context.window_tokens)) : null
  const total = tokens(statistics.total_tokens, locale ?? "", true)
  return <div role="group" aria-label={t("chat.statistics.label")} className="conversation-statistics" data-conversation-statistics>
    <Metric id="activity" icon={<GaugeIcon aria-hidden="true" />} title={t("chat.statistics.activity")}
      label={speed ? `${counts} · ${speed}` : counts}>
      <dl className="conversation-stat-details">
        <dt>{t("chat.statistics.rounds")}</dt><dd>{statistics.rounds}</dd>
        <dt>{t("chat.statistics.steps")}</dt><dd>{statistics.steps}</dd>
        {speed && <><dt>{t("chat.statistics.averageSpeed")}</dt><dd>{speed}</dd></>}
      </dl>
      {speed && <p className="mt-2 text-muted-foreground">{t("chat.statistics.speedHint")}</p>}
    </Metric>
    {statistics.total_tokens > 0 && <Metric id="usage" icon={<DatabaseIcon aria-hidden="true" />}
      title={t("chat.statistics.usage")} label={t("chat.statistics.tokenCount", { count: statistics.estimated ? `≈${total}` : total })}>
      <dl className="conversation-stat-details">
        <dt>{t("chat.statistics.input")}</dt><dd>{tokens(statistics.input_tokens, locale ?? "")}</dd>
        <dt>{t("chat.statistics.output")}</dt><dd>{tokens(statistics.output_tokens, locale ?? "")}</dd>
        <dt>{t("chat.statistics.total")}</dt><dd>{tokens(statistics.total_tokens, locale ?? "")}</dd>
      </dl>
      {statistics.estimated && <p className="mt-2 text-muted-foreground">{t("chat.statistics.estimated")}</p>}
      {statistics.partial && <p className="mt-2 text-muted-foreground">{t("chat.statistics.partial")}</p>}
    </Metric>}
    {pressure !== null && context && <Metric id="context"
      icon={<span aria-hidden="true" className="conversation-context-ring"
        style={{ "--context-used": `${pressure}%` } as CSSProperties} />}
      title={t("chat.statistics.context")} label={`${pressure}%`}>
      <dl className="conversation-stat-details">
        <dt>{t("chat.statistics.input")}</dt><dd>{tokens(context.input_tokens, locale ?? "")}</dd>
        <dt>{t("chat.statistics.capacity")}</dt><dd>{tokens(context.window_tokens, locale ?? "")}</dd>
      </dl>
      <p className="mt-2 text-muted-foreground">{t("chat.statistics.contextHint")}</p>
    </Metric>}
  </div>
})

export function RunUsageReading({ reading }: { reading: ConversationTokenReading }) {
  const { t, i18n } = useTranslation()
  if (reading.total_tokens <= 0) return null
  const locale = i18n.resolvedLanguage ?? ""
  const amount = tokens(reading.total_tokens, locale, true)
  const label = t("chat.statistics.runTokens", { count: reading.estimated ? `≈${amount}` : amount })
  const title = [t("chat.statistics.runTokens", { count: tokens(reading.total_tokens, locale) }),
    reading.estimated ? t("chat.statistics.estimated") : "",
    reading.partial ? t("chat.statistics.partial") : ""].filter(Boolean).join(" · ")
  return <span className="inline-flex items-center gap-1.5 text-xs" title={title} data-answer-run-usage>
    <DatabaseIcon aria-hidden="true" className="size-3.5" />
    {label}
  </span>
}

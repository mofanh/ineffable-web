import { memo, type CSSProperties, type ReactNode } from "react"
import { CircleDashedIcon, DatabaseIcon, GaugeIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ConversationTokenReading, ConversationUsageStatistics } from "@/lib/api/api-client"

function tokens(value: number, locale: string, compact = false) {
  if (!compact || value < 1_000) return value.toLocaleString(locale)
  const scale = value < 1_000_000 ? 1_000 : 1_000_000
  const count = (value / scale).toLocaleString(locale, { maximumFractionDigits: 1 })
  return count + (scale === 1_000 ? "K" : "M")
}

function cachePercent(read: number, input: number, locale: string | undefined) {
  const format = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 })
  const ratio = read / input
  if (read > 0 && ratio < 0.001) return `<${format.format(0.001)}`
  if (read < input && ratio > 0.999) return `>${format.format(0.999)}`
  return format.format(ratio)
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
  const reportedCache = statistics.cache
  const cache = reportedCache && Number.isSafeInteger(reportedCache.read_tokens) &&
      Number.isSafeInteger(reportedCache.input_tokens) &&
      reportedCache.read_tokens >= 0 && reportedCache.read_tokens <= reportedCache.input_tokens
    ? reportedCache : null
  const cacheHit = cache && cache.input_tokens > 0 ? cachePercent(cache.read_tokens, cache.input_tokens, locale) : null
  const context = statistics.context
  const contextInput = context && Number.isSafeInteger(context.input_tokens) && context.input_tokens >= 0
    ? context.input_tokens : null
  const windowTokens = context?.window_tokens
  const capacity = typeof windowTokens === "number" && Number.isSafeInteger(windowTokens) && windowTokens > 0
    ? windowTokens : null
  const exceedsWindow = contextInput !== null && capacity !== null && contextInput > capacity
  const pressure = contextInput !== null && capacity !== null
    ? Math.min(100, Math.round(contextInput * 100 / capacity)) : null
  const total = tokens(statistics.total_tokens, locale ?? "", true)
  const usageLabel = t("chat.statistics.tokenCount", { count: statistics.estimated ? `≈${total}` : total })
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
    {(statistics.total_tokens > 0 || cache) && <Metric id="usage" icon={<DatabaseIcon aria-hidden="true" />}
      title={t("chat.statistics.usage")}
      label={cacheHit === null ? usageLabel : `${usageLabel} · ${t("chat.statistics.cacheHit", { percent: cacheHit })}`}>
      <dl className="conversation-stat-details">
        <dt>{t("chat.statistics.input")}</dt><dd>{tokens(statistics.input_tokens, locale ?? "")}</dd>
        <dt>{t("chat.statistics.output")}</dt><dd>{tokens(statistics.output_tokens, locale ?? "")}</dd>
        <dt>{t("chat.statistics.total")}</dt><dd>{tokens(statistics.total_tokens, locale ?? "")}</dd>
        {cache && <>
          <dt>{t("chat.statistics.cacheRead")}</dt><dd>{tokens(cache.read_tokens, locale ?? "")}</dd>
          <dt>{t("chat.statistics.cacheSampleInput")}</dt><dd>{tokens(cache.input_tokens, locale ?? "")}</dd>
        </>}
      </dl>
      {!cache && <p className="mt-2 text-muted-foreground">{t("chat.statistics.cacheUnavailable")}</p>}
      {cache?.input_tokens === 0 && <p className="mt-2 text-muted-foreground">{t("chat.statistics.cacheZeroInput")}</p>}
      {cacheHit !== null && cache?.partial && <p className="mt-2 text-muted-foreground">{t("chat.statistics.cachePartial")}</p>}
      {statistics.estimated && <p className="mt-2 text-muted-foreground">{t("chat.statistics.estimated")}</p>}
      {statistics.partial && <p className="mt-2 text-muted-foreground">{t("chat.statistics.partial")}</p>}
    </Metric>}
    {contextInput !== null && <Metric id="context"
      icon={pressure === null ? <CircleDashedIcon aria-hidden="true" /> :
        <span aria-hidden="true" className="conversation-context-ring"
          style={{ "--context-used": `${pressure}%` } as CSSProperties} />}
      title={t("chat.statistics.context")}
      label={pressure === null
        ? t("chat.statistics.contextTokens", { count: tokens(contextInput, locale ?? "", true) })
        : exceedsWindow ? ">100%" : `${pressure}%`}>
      <dl className="conversation-stat-details">
        <dt>{t("chat.statistics.input")}</dt><dd>{tokens(contextInput, locale ?? "")}</dd>
        <dt>{t("chat.statistics.capacity")}</dt>
        <dd>{capacity === null ? t("chat.statistics.capacityUnavailable") : tokens(capacity, locale ?? "")}</dd>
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

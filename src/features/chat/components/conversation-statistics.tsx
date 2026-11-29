import { memo, useState, type ReactNode } from "react"
import { DatabaseIcon, GaugeIcon, InfoIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ConversationCacheReading, ConversationTokenReading, ConversationUsageStatistics } from "@/lib/api/api-client"
import { formatConversationDuration } from "../model/conversation-duration"

type MetricId = "activity" | "usage" | "context"

function count(value: number | null | undefined): value is number {
  return value != null && Number.isSafeInteger(value) && value >= 0
}

function tokens(value: number, locale?: string, compact = false) {
  if (!compact || value < 1_000) return value.toLocaleString(locale)
  const scale = value < 1_000_000 ? 1_000 : 1_000_000
  return (value / scale).toLocaleString(locale, { maximumFractionDigits: 1 }) + (scale === 1_000 ? "K" : "M")
}

function cachePercent(cache: ConversationCacheReading | null | undefined, locale?: string) {
  const read = cache?.read_tokens
  const input = cache?.input_tokens
  if (!count(read) || !count(input) || input <= 0 || read > input) return null
  const format = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 })
  const ratio = read / input
  if (read > 0 && ratio < 0.001) return "<" + format.format(0.001)
  if (read < input && ratio > 0.999) return ">" + format.format(0.999)
  return format.format(ratio)
}

function Detail({ label, value }: { label: ReactNode; value: ReactNode }) {
  if (value == null) return null
  return <><dt>{label}</dt><dd>{value}</dd></>
}

function Metric({ id, icon, label, secondary, title, value, active, select, children }: {
  id: MetricId | "run"
  icon: ReactNode
  label?: string
  secondary?: string
  title: string
  value?: string
  active?: MetricId | null
  select?: (id: MetricId, open: boolean) => void
  children: ReactNode
}) {
  const reading = label && secondary ? `${label} · ${secondary}` : label
  return <Popover
    open={id === "run" ? undefined : active === id}
    onOpenChange={id === "run" || !select ? undefined : open => select(id, open)}>
    <PopoverTrigger asChild>
      <button type="button" data-composer-stat={id === "run" ? undefined : id}
        data-answer-run-usage={(id === "run" && Boolean(reading)) || undefined}
        className="conversation-statistic" title={reading ?? title} aria-label={reading ? `${title} ${reading}` : title}>
        {icon}
        {label && <span className="conversation-stat-label">
          {label}
          {secondary && <><span className="conversation-stat-separator" aria-hidden="true">·</span>{secondary}</>}
        </span>}
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} aria-label={title}
      className="conversation-stat-dialog" data-stat-detail={id}>
      <header className="conversation-stat-heading">
        <h3>{icon}{title}</h3>
        {value && <span>{value}</span>}
      </header>
      {children}
    </PopoverContent>
  </Popover>
}

function UsageDetails({ reading, hit, model }: {
  reading: ConversationTokenReading
  hit: string | null
  model?: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const cache = reading.cache
  const exact = (value?: number | null) => count(value) ? tokens(value, i18n.resolvedLanguage) : null
  const writePartial = count(cache?.write_input_tokens) && count(reading.input_tokens) &&
    cache.write_input_tokens < reading.input_tokens
  return <>
    <dl className="conversation-stat-details">
      <Detail label={t("presentation.model")} value={model} />
      <Detail label={t("chat.statistics.cacheRate")} value={hit ?? "—"} />
      <Detail label={t("chat.statistics.input")} value={exact(reading.input_tokens)} />
      <Detail label={t("chat.statistics.uncached")} value={exact(cache?.uncached_tokens)} />
      <Detail label={t("chat.statistics.cacheRead")} value={exact(cache?.read_tokens)} />
      <Detail label={t("chat.statistics.cacheWrite")} value={exact(cache?.write_tokens)} />
      <Detail label={t("chat.statistics.output")} value={exact(reading.output_tokens)} />
      {cache?.partial && <Detail label={t("chat.statistics.cacheSampleInput")} value={exact(cache.input_tokens)} />}
    </dl>
    {!count(cache?.read_tokens) && <p>{t("chat.statistics.cacheUnavailable")}</p>}
    {cache?.input_tokens === 0 && <p>{t("chat.statistics.cacheZeroInput")}</p>}
    {hit !== null && cache?.partial && <p>{t("chat.statistics.cachePartial")}</p>}
    {writePartial && <p>{t("chat.statistics.cacheWritePartial")}</p>}
    {reading.estimated && <p>{t("chat.statistics.estimated")}</p>}
    {reading.partial && <p>{t("chat.statistics.partial")}</p>}
  </>
}

const contextParts = [
  { key: "system_tokens", label: "chat.statistics.contextSystem", color: "system" },
  { key: "tool_tokens", label: "chat.statistics.contextTools", color: "tools" },
  { key: "message_tokens", label: "chat.statistics.contextMessages", color: "messages" },
] as const

const contextRingRadius = 5.5
const contextRingLength = 2 * Math.PI * contextRingRadius

function ContextRing({ pressure }: { pressure: number | null }) {
  return <svg className="conversation-context-ring" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
    <circle className="conversation-context-ring-track" cx="7" cy="7" r={contextRingRadius}
      strokeDasharray={pressure === null ? "1.5 2" : undefined} />
    {pressure !== null && pressure > 0 && <circle className="conversation-context-ring-fill"
      cx="7" cy="7" r={contextRingRadius} transform="rotate(-90 7 7)"
      strokeDasharray={`${contextRingLength * pressure / 100} ${contextRingLength}`} />}
  </svg>
}

export const ConversationStatisticsDock = memo(function ConversationStatisticsDock({ statistics }: {
  statistics: ConversationUsageStatistics | null
}) {
  const { t, i18n } = useTranslation()
  const [active, setActive] = useState<MetricId | null>(null)
  const hasActivity = (statistics?.steps ?? 0) > 0
  const hasUsage = (statistics?.total_tokens ?? 0) > 0 || Boolean(statistics?.cache)
  const context = statistics?.context
  const contextInput = count(context?.input_tokens) ? context.input_tokens : null
  if (!statistics || (!hasActivity && !hasUsage && contextInput === null)) {
    return <div className="conversation-statistics" aria-hidden="true" />
  }

  const locale = i18n.resolvedLanguage
  const rate = statistics.average_generation_tokens_per_second
  const legacyRate = statistics.average_output_tokens_per_second
  const speed = (value: number | null | undefined) => value != null && Number.isFinite(value) && value >= 0
    ? t("chat.statistics.speed", { count: Math.round(value) }) : null
  const generationSpeed = speed(rate)
  const requestSpeed = generationSpeed === null ? speed(legacyRate) : null
  const readingSpeed = generationSpeed ?? requestSpeed
  const counts = t("chat.statistics.counts", { rounds: statistics.rounds, steps: statistics.steps })
  const hit = cachePercent(statistics.cache, locale)
  const capacity = count(context?.window_tokens) && context.window_tokens > 0 ? context.window_tokens : null
  const pressure = contextInput !== null && capacity !== null ? Math.min(100, 100 * contextInput / capacity) : null
  const exceedsWindow = contextInput !== null && capacity !== null && contextInput > capacity
  const contextLabel = pressure === null ? null : exceedsWindow ? ">100%" : Math.round(pressure) + "%"
  const parts = contextParts.flatMap(part => {
    const value = context?.input_estimate?.[part.key]
    return count(value) ? [{ ...part, value }] : []
  })
  const partTotal = parts.reduce((total, part) => total + part.value, 0)
  const total = tokens(statistics.total_tokens, locale, true)
  const usageLabel = t("chat.statistics.tokenCount", { count: statistics.estimated ? "≈" + total : total })
  const select = (id: MetricId, open: boolean) => setActive(previous => open ? id : previous === id ? null : previous)

  return <div role="group" aria-label={t("chat.statistics.label")} className="conversation-statistics" data-conversation-statistics>
    {hasActivity && <Metric id="activity" icon={<GaugeIcon aria-hidden="true" />} title={t("chat.statistics.activity")}
      label={readingSpeed ? counts + " · " + readingSpeed : counts} value={counts} active={active} select={select}>
      <dl className="conversation-stat-details">
        <Detail label={t("chat.statistics.modelTime")} value={formatConversationDuration(statistics.model_time_ms, true)} />
        <Detail label={t("chat.statistics.toolTime")} value={formatConversationDuration(statistics.tool_time_ms, true)} />
        <Detail label={t("chat.statistics.firstToken")} value={formatConversationDuration(statistics.average_first_token_ms, true)} />
        <Detail label={t("chat.statistics.generationSpeed")} value={generationSpeed} />
        <Detail label={t("chat.statistics.averageSpeed")} value={requestSpeed} />
      </dl>
      {requestSpeed && <p>{t("chat.statistics.speedHint")}</p>}
    </Metric>}
    {hasUsage && <Metric id="usage" icon={<DatabaseIcon aria-hidden="true" />}
      title={t("chat.statistics.usage")} active={active} select={select}
      label={usageLabel} secondary={t("chat.statistics.cacheHit", { percent: hit ?? "—" })}
      value={t("chat.statistics.tokenCount", { count: tokens(statistics.total_tokens, locale) })}>
      <UsageDetails reading={statistics} hit={hit} />
    </Metric>}
    {contextInput !== null && <Metric id="context" active={active} select={select}
      icon={<ContextRing pressure={pressure} />}
      title={t("chat.statistics.context")}
      value={contextLabel !== null && capacity !== null
        ? `${contextLabel} · ${tokens(contextInput, locale, true)} / ${tokens(capacity, locale, true)}`
        : undefined}
      label={contextLabel ?? t("chat.statistics.contextTokens", { count: tokens(contextInput, locale, true) })}>
      {pressure !== null && <div className="conversation-context-bar" aria-hidden="true">
        {partTotal > 0 ? parts.filter(part => part.value > 0).map(part =>
          <span key={part.key} data-context-part={part.color} style={{ width: pressure * part.value / partTotal + "%" }} />)
          : <span style={{ width: pressure + "%" }} />}
      </div>}
      <dl className="conversation-stat-details">
        <Detail label={t("chat.statistics.input")} value={tokens(contextInput, locale)} />
        <Detail label={t("chat.statistics.capacity")} value={capacity === null ? t("chat.statistics.capacityUnavailable") : tokens(capacity, locale)} />
        {parts.map(part => <Detail key={part.key} label={<><i data-context-part={part.color} aria-hidden="true" />{t(part.label)}</>}
          value={"≈" + tokens(part.value, locale)} />)}
      </dl>
      <p>{t("chat.statistics.contextHint")}</p>
    </Metric>}
  </div>
})

export function AnswerDetails({ reading, model, metadata }: {
  reading?: ConversationTokenReading
  model?: ReactNode
  metadata?: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const usage = reading && reading.total_tokens > 0 ? reading : undefined
  if (!usage && !model && !metadata) return null

  const locale = i18n.resolvedLanguage
  const prefix = usage?.estimated ? "≈" : ""
  const label = usage ? t("chat.statistics.runTokens", {
    count: prefix + tokens(usage.total_tokens, locale, true),
  }) : undefined
  return <Metric id="run" label={label}
    icon={usage ? <DatabaseIcon aria-hidden="true" /> : <InfoIcon aria-hidden="true" />}
    title={usage ? t("chat.statistics.runUsage") : t("presentation.answerDetails")}
    value={usage ? t("chat.statistics.tokenCount", { count: prefix + tokens(usage.total_tokens, locale) }) : undefined}>
    {usage ? (
      <UsageDetails reading={usage} hit={cachePercent(usage.cache, locale)} model={model} />
    ) : model && (
      <dl className="conversation-stat-details">
        <Detail label={t("presentation.model")} value={model} />
      </dl>
    )}
    {usage && metadata ? (
      <details className="conversation-answer-extra">
        <summary>{t("presentation.answerDetails")}</summary>
        {metadata}
      </details>
    ) : metadata}
  </Metric>
}

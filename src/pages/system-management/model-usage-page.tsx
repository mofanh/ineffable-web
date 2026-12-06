import * as React from "react"
import { useTranslation } from "react-i18next"
import { ActivityIcon, BarChart3Icon, TrendingUpIcon } from "lucide-react"
import { AppSectionCard, DataTableBody, DataTableHeader, DataTableShell, EmptyState } from "@/components/app"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { buildModelUsageChart, UsageTimeseriesPanel, type ModelUsageMetric } from "@/features/admin-usage/usage-timeseries"
import { useAuthSession } from "@/features/auth/app-session"
import { modelChoiceLabel } from "@/features/models/api/model-services"
import {
  listAdminModelMonthlyUsage, listAdminModelProfiles, listAdminModelUsageTimeseries,
  type AdminUsageRange,
} from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { getCurrentLocale } from "@/lib/i18n/i18n"
import { AdminAccessDenied, SystemPageShell } from "./shared"

export function SystemModelUsagePage() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId, currentUser } = useAuthSession()
  const [range, setRange] = React.useState<AdminUsageRange>("30d")
  const [metric, setMetric] = React.useState<ModelUsageMetric>("credits")
  const [month, setMonth] = React.useState<string | null>(null)
  const isAdmin = currentUser?.role === "admin"
  const load = React.useCallback(async () => {
    const [{ profiles }, { usage }] = await Promise.all([
      listAdminModelProfiles(accessToken!, currentSessionId ?? undefined),
      listAdminModelMonthlyUsage(accessToken!, 6),
    ])
    return { profiles, usage }
  }, [accessToken, currentSessionId])
  const monthly = useApiResource({
    enabled: Boolean(accessToken && isAdmin),
    cacheKey: ["system-model-usage", currentSessionId],
    load,
    errorMessage: t("system.models.loadFailed"),
  })
  const loadTimeseries = React.useCallback(
    () => listAdminModelUsageTimeseries(accessToken!, range),
    [accessToken, range],
  )
  const timeseries = useApiResource({
    enabled: Boolean(accessToken && isAdmin),
    cacheKey: ["system-model-usage-timeseries", currentSessionId, range],
    load: loadTimeseries,
    errorMessage: t("system.usageTimeseries.loadFailed"),
  })
  const profiles = monthly.data?.profiles
  const chart = React.useMemo(() => buildModelUsageChart(profiles ?? [], timeseries.data, metric), [profiles, timeseries.data, metric])
  const byId = new Map(profiles?.map(model => [model.id, modelChoiceLabel(model)]))
  const utcMonth = new Date().toISOString().slice(0, 7).replace("-", "")
  const usage = monthly.data?.usage ?? []
  const months = [...new Set([utcMonth, ...usage.map(row => row.period_yyyymm)])].sort().reverse()
  const reportMonth = month && months.includes(month) ? month : utcMonth
  const currentRows = usage.filter(row => row.period_yyyymm === utcMonth)
  const rows = usage.filter(row => row.period_yyyymm === reportMonth)
    .sort((a, b) => b.charged_credits - a.charged_credits || a.model_profile_id.localeCompare(b.model_profile_id))
  const format = new Intl.NumberFormat(getCurrentLocale(), { maximumFractionDigits: 2 })
  const metrics = [
    { label: t("system.models.metrics.credits"), value: format.format(currentRows.reduce((sum, row) => sum + row.charged_credits, 0)),
      detail: t("system.models.metrics.creditsDetail"), icon: BarChart3Icon, tone: "blue" as const },
    { label: t("system.models.metrics.requests"), value: format.format(currentRows.reduce((sum, row) => sum + row.request_count, 0)),
      detail: t("system.models.metrics.requestsDetail"), icon: ActivityIcon, tone: "green" as const },
  ]

  if (!isAdmin) return <AdminAccessDenied />
  return (
    <SystemPageShell title={t("modelServices.usage")} metrics={metrics} state="idle"
      resourceState={monthly.state} resourceError={monthly.error} message="" error=""
      onRefresh={() => {
        void monthly.reload()
        void timeseries.reload()
      }}
    >
      <AppSectionCard title={t("system.models.usageTitle")} description={t("system.models.usageDescription")} icon={TrendingUpIcon}>
        <UsageTimeseriesPanel range={range} onRangeChange={setRange} metric={metric}
          onMetricChange={value => setMetric(value as ModelUsageMetric)}
          metricOptions={["credits", "requests", "tokens", "failureRate", "latency"]}
          granularity={timeseries.data?.granularity} state={timeseries.state}
          error={timeseries.error} onRetry={timeseries.reload} empty={timeseries.data?.has_data === false}
          data={chart.data} series={chart.series} />
      </AppSectionCard>
      <AppSectionCard title={t("modelServices.monthlyUsage")} actions={months.length > 1 && (
        <Select value={reportMonth} onValueChange={setMonth}>
          <SelectTrigger aria-label={t("modelServices.usageMonth")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {months.map(period => <SelectItem key={period} value={period}>{period.slice(0, 4)}-{period.slice(4)}</SelectItem>)}
          </SelectContent>
        </Select>
      )}>
        {rows.length ? (
          <DataTableShell tableClassName="min-w-0">
            <DataTableHeader>
              <tr className="wrap-anywhere text-left text-xs text-muted-foreground [&>th]:px-2 [&>th]:py-2 [&>th]:font-medium sm:[&>th]:px-3">
                <th scope="col">{t("system.models.columns.model")}</th>
                <th scope="col" className="text-right">{t("system.usageTimeseries.metrics.requests")}</th>
                <th scope="col" className="text-right">{t("system.usageTimeseries.metrics.tokens")}</th>
                <th scope="col" className="text-right">{t("system.usageTimeseries.metrics.credits")}</th>
              </tr>
            </DataTableHeader>
            <DataTableBody>
              {rows.map(row => (
                <tr key={row.model_profile_id} className="wrap-anywhere text-sm [&>td]:px-2 [&>td]:py-2 sm:[&>td]:px-3">
                  <td>{byId.get(row.model_profile_id) ?? row.model_profile_id}</td>
                  <td className="text-right tabular-nums">{format.format(row.request_count)}</td>
                  <td className="text-right tabular-nums">{format.format(row.raw_total_tokens)}</td>
                  <td className="text-right tabular-nums">{format.format(row.charged_credits)}</td>
                </tr>
              ))}
            </DataTableBody>
          </DataTableShell>
        ) : <EmptyState title={t("modelServices.emptyMonthlyUsage")} />}
      </AppSectionCard>
    </SystemPageShell>
  )
}

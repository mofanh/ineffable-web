import { useTranslation } from "react-i18next"
import { FormField, ToggleField } from "@/components/app"
import type { NotificationSource } from "./api"

const labels = {
  automation: "channels.notifications.automation",
  task: "channels.notifications.task",
  subagent: "channels.notifications.subagent",
} satisfies Record<NotificationSource, string>

const sources = Object.keys(labels) as NotificationSource[]

export function NotificationSettings({ enabled, allowed, value, onChange }: {
  enabled: boolean
  allowed: boolean
  value: NotificationSource[]
  onChange: (next: NotificationSource[]) => void
}) {
  const { t } = useTranslation()
  const hint = !allowed ? "channels.notifications.allowOwner"
    : !enabled ? "channels.notifications.enable" : "channels.notifications.scope"
  return <FormField group label={t("channels.notifications.title")} description={t(hint)}>
    <div className="divide-y">
      {sources.map(source => <ToggleField key={source} label={t(labels[source])}
        className="min-h-9 rounded-none border-0 px-0 py-1 max-md:min-h-11"
        checked={value.includes(source)} disabled={!enabled || !allowed}
        onCheckedChange={checked => onChange(sources.filter(item => item === source ? checked : value.includes(item)))} />)}
    </div>
  </FormField>
}

export function NotificationSummary({ value }: { value: NotificationSource[] }) {
  const { t, i18n } = useTranslation()
  const selected = sources.filter(item => value.includes(item))
  if (!selected.length) return null
  const list = new Intl.ListFormat(i18n.language, { style: "short" })
  return <span>{t("channels.notifications.summary", { sources: list.format(selected.map(item => t(labels[item]))) })}</span>
}

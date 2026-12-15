import { useTranslation } from "react-i18next"
import { FormSection } from "@/components/app"
import { DeploymentSettings } from "./deployment-settings"

export type LongTaskPolicy = {
  default_round_limit: number
  todo_allow_parallel: boolean
  todo_reminder_interval_steps: number
}

export function LongTaskSettings({ policy }: { policy?: LongTaskPolicy | null }) {
  const { t } = useTranslation()
  if (!policy) return <p role="status" className="text-sm text-muted-foreground">{t("pluginHub.unavailable")}</p>
  return (
    <div className="space-y-8">
      <FormSection title={t("builtin.longTaskUsage")} description={t("builtin.longTaskStart")}>
        <dl className="space-y-4">
          {(["goal", "plan"] as const).map(command => (
            <div key={command} className="space-y-1">
              <dt className="flex items-center gap-2 text-sm font-medium">
                {t(`builtin.longTaskComponent.${command}`)}
                <code className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal">/{command}</code>
              </dt>
              <dd className="text-sm leading-6 text-muted-foreground">{t(`builtin.longTaskHelp.${command}`)}</dd>
            </div>
          ))}
        </dl>
      </FormSection>
      <DeploymentSettings values={[
        [t("builtin.defaultGoalLimit"), policy.default_round_limit],
        [t("builtin.concurrentTodos"), t(policy.todo_allow_parallel ? "builtin.enabled" : "builtin.disabled")],
        [t("builtin.todoReminder"), policy.todo_reminder_interval_steps === 0
          ? t("builtin.disabled") : t("builtin.todoReminderSteps", { steps: policy.todo_reminder_interval_steps })],
      ]} />
    </div>
  )
}

import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { FormSection } from "@/components/app"

export function DeploymentSettings({ values }: { values: [string, ReactNode][] }) {
  const { t } = useTranslation()
  return (
    <FormSection title={t("builtin.deployment")}>
      <p className="text-sm text-muted-foreground">{t("pluginHub.deploy")}</p>
      <dl className="grid gap-x-8 gap-y-4 @min-[20rem]/app-page:grid-cols-2">
        {values.map(([label, value]) => (
          <div key={label} className="min-w-0 space-y-1 wrap-anywhere">
            <dt className="text-[13px] leading-5 text-muted-foreground">{label}</dt>
            <dd className="text-sm leading-5 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </FormSection>
  )
}

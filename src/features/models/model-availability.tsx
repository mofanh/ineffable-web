import { useTranslation } from "react-i18next"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AdminPlanModelAccess } from "@/lib/api/api-client"

const modes = ["hidden", "catalog", "available"] as const
export type ModelAvailability = typeof modes[number]

export function modelAvailability(access?: Pick<AdminPlanModelAccess, "visible" | "usable">): ModelAvailability {
  if (!access?.visible) return "hidden"
  return access.usable ? "available" : "catalog"
}

export function modelAvailabilityFlags(mode: ModelAvailability) {
  return { visible: mode !== "hidden", usable: mode === "available" }
}

export function ModelAvailabilitySelect({ value, label, onChange }: {
  value: ModelAvailability
  label: string
  onChange?: (mode: ModelAvailability) => void
}) {
  const { t } = useTranslation()
  if (!onChange) return <span className="text-sm text-muted-foreground">{t(`modelServices.availability.${value}`)}</span>
  return (
    <Select value={value} onValueChange={value => onChange(value as ModelAvailability)}>
      <SelectTrigger aria-label={label} className="max-w-full shrink-0"><SelectValue /></SelectTrigger>
      <SelectContent position="popper">
        {modes.map(mode => <SelectItem key={mode} value={mode}>{t(`modelServices.availability.${mode}`)}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

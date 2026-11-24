import { createContext, useContext } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"

export const ToolTrajectoryLink = createContext<((id: string) => void) | null>(null)

export function InspectToolCall({ id }: { id: string }) {
  const inspect = useContext(ToolTrajectoryLink)
  const { t } = useTranslation()
  return inspect && <Button size="sm" variant="ghost" onClick={() => inspect(id)}>{t("workbench.inspectTrajectory")}</Button>
}

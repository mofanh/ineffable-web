import { createContext, useContext } from "react"
import { useTranslation } from "react-i18next"

export const ToolTrajectoryLink = createContext<((id: string) => void) | null>(null)

export function InspectToolCall({ id }: { id: string }) {
  const inspect = useContext(ToolTrajectoryLink)
  const { t } = useTranslation()
  if (!inspect) return null

  return (
    <button type="button" className="chat-tool-inspect" title={t("workbench.inspectTrajectory")} onClick={() => inspect(id)}>
      <svg width="12" height="12" aria-hidden="true">
        <use href="#dsw-icon-inspect-outline-regular" />
      </svg>
      {t("workbench.inspectToolCall")}
    </button>
  )
}

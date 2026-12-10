import { useTranslation } from "react-i18next"
import type { ToolDetail, ToolSkillEntry } from "../model/tool-call-presentation"

export function ToolDetailSections({ details }: { details: ToolDetail[] }) {
  if (details.length === 0) return null
  return (
    <dl className="chat-tool-io">
      {details.map(({ label, content }, index) => (
        <div key={index} className="chat-tool-io-section" data-tool-detail>
          <dt>{label}</dt>
          <dd><pre tabIndex={0} aria-label={label}>{content}</pre></dd>
        </div>
      ))}
    </dl>
  )
}

export function ToolSkillCatalog({ skills }: { skills: ToolSkillEntry[] }) {
  const { t } = useTranslation()
  if (skills.length === 0) return <p className="px-3 py-2">{t("chat.agent.toolResults.noSkills")}</p>
  return (
    <ul className="chat-tool-skill-catalog" data-tool-skill-catalog tabIndex={0} aria-label={t("chat.agent.toolTitles.listSkills")}>
      {skills.map(({ name, description }, index) => (
        <li key={index}>
          <span className="font-medium text-foreground">{name}</span>
          {description && <p>{description}</p>}
        </li>
      ))}
    </ul>
  )
}

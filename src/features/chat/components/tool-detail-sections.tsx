import { useContext, useState } from "react"
import { useTranslation } from "react-i18next"
import type { ToolDetail, ToolSkillEntry } from "../model/tool-call-presentation"
import { ToolTrajectoryLink } from "./tool-trajectory-link"

// A preview needs a tab stop only when keyboard scrolling is useful.
function focusScrollablePreview(node: HTMLElement | null) {
  if (!node) return
  const update = () => {
    if (node.scrollHeight > node.clientHeight) node.tabIndex = 0
    else node.removeAttribute("tabindex")
  }
  update()
  const observer = new ResizeObserver(update)
  observer.observe(node)
  return () => observer.disconnect()
}

export function ToolDetailSections({ details }: { details: ToolDetail[] }) {
  if (details.length === 0) return null
  return (
    <dl className="chat-tool-io">
      {details.map(({ label, content }, index) => (
        <div key={index} className="chat-tool-io-section" data-tool-detail>
          <dt>{label}</dt>
          <dd><pre ref={focusScrollablePreview} aria-label={label}>{content}</pre></dd>
        </div>
      ))}
    </dl>
  )
}

export function RawToolDetails({ details }: { details: ToolDetail[] }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return <details className="mt-2 min-w-0" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-[11px] text-foreground/65">{t("chat.agent.toolResults.rawResult")}</summary>
    {open && <ToolDetailSections details={details} />}
  </details>
}

export function ToolSkillCatalog({ skills, rawDetails, nodeId }: {
  skills: ToolSkillEntry[]
  rawDetails: ToolDetail[]
  nodeId?: string
}) {
  const { t } = useTranslation()
  const inspect = useContext(ToolTrajectoryLink)
  const nameCounts = new Map<string, number>()
  for (const { name } of skills) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)

  return (
    <>
      {skills.length ? <ul className="chat-tool-skill-catalog" data-tool-skill-catalog ref={focusScrollablePreview} aria-label={t("chat.agent.toolTitles.listSkills")}>
        {skills.map(({ name, description, source, provider }, index) => {
          const location = source === "local" ? t("chat.agent.toolResults.localSkill")
            : source === "remote" ? "Sandbox" : source
          const qualifier = (nameCounts.get(name) ?? 0) > 1
            ? [location, provider === location ? "" : provider].filter(Boolean).join(" · ") : ""
          return (
            <li key={index}>
              <span className="font-medium text-foreground">{name}</span>
              {qualifier && <span className="ms-2 text-[11px] text-muted-foreground">{qualifier}</span>}
              {description && <p>{description}</p>}
            </li>
          )
        })}
      </ul> : <p className="px-3 py-2">{t("chat.agent.toolResults.noSkills")}</p>}
      {(!nodeId || !inspect) && <RawToolDetails details={rawDetails} />}
    </>
  )
}

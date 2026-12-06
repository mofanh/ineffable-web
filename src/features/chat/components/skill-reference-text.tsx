import { Fragment, type ReactNode } from "react"
import type { SkillReferenceRange } from "../model/chat-input-references"

export function SkillReferenceText({ text, references, renderText = value => value }: {
  text: string
  references: SkillReferenceRange[]
  renderText?: (text: string, offset: number) => ReactNode
}) {
  const trailingStart = references.at(-1)?.end ?? 0
  return <>
    {references.map(({ start, end }, index) => {
      const precedingEnd = references[index - 1]?.end ?? 0
      return <Fragment key={start}>
        {renderText(text.slice(precedingEnd, start), precedingEnd)}
        <span data-chat-skill-reference className="chat-skill-reference">{text.slice(start, end)}</span>
      </Fragment>
    })}
    {renderText(text.slice(trailingStart), trailingStart)}
  </>
}

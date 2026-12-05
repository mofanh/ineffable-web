import { Fragment, type ReactNode } from "react"
import type { SkillReferenceRange } from "../model/chat-input-references"

export function SkillReferenceText({ text, references, renderText = value => value }: {
  text: string
  references: SkillReferenceRange[]
  renderText?: (text: string) => ReactNode
}) {
  return <>
    {references.map(({ start, end }, index) => <Fragment key={start}>
      {renderText(text.slice(references[index - 1]?.end ?? 0, start))}
      <span data-chat-skill-reference className="chat-skill-reference">{text.slice(start, end)}</span>
    </Fragment>)}
    {renderText(text.slice(references.at(-1)?.end ?? 0))}
  </>
}

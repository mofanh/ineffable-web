import { quotedOffsets } from "@/lib/message-quotes"
import { joinFileReferences, splitFileReferences, type WorkspaceFileReference } from "@/lib/workspace-file-reference"

export type SkillReference = { token: string; name?: string }
export type SkillReferenceRange = SkillReference & { start: number; end: number }

type ChatInput = {
  text: string
  fileReferences: WorkspaceFileReference[]
  skillReferences: SkillReferenceRange[]
}

const skillToken = String.raw`\$<[^<>\s]+?::[^<>\s]+>`
const validSkillToken = new RegExp(`^${skillToken}$`)
const skillMarkup = new RegExp(String.raw`\[([^\][<>\r\n]*)\]\((${skillToken})\)|(${skillToken})`, "g")
const labelEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "[": "&#91;", "]": "&#93;" }
const entityLabels = new Map(Object.entries(labelEntities).map(([character, entity]) => [entity, character]))

export function makeSkillReference(provider: string, id: string, name: string): SkillReference | undefined {
  const token = `$<${provider}::${id}>`
  if (!provider || !id || provider.includes("::") || provider.endsWith(":") || !validSkillToken.test(token)) return
  return { token, name: name.replace(/[\r\n]+/g, " ") }
}

export function splitChatInput(content: string, unnamedSkill: string): ChatInput {
  const { text: source, references: fileReferences } = splitFileReferences(content)
  if (!source.includes("$<")) return { text: source, fileReferences, skillReferences: [] }

  let text = ""
  let previousEnd = 0
  const skillReferences: SkillReferenceRange[] = []
  const quoted = quotedOffsets(source)
  for (const match of source.matchAll(skillMarkup)) {
    if (quoted(match.index, match[0].length)) continue
    text += source.slice(previousEnd, match.index)
    const name = match[1]?.replace(/&(?:amp|lt|gt|#91|#93);/g, entity => entityLabels.get(entity) ?? entity)
    const start = text.length
    text += "/" + (name || unnamedSkill)
    skillReferences.push({ token: match[2] ?? match[3], name, start, end: text.length })
    previousEnd = match.index + match[0].length
  }
  return { text: text + source.slice(previousEnd), fileReferences, skillReferences }
}

export function joinChatInput({ text, fileReferences, skillReferences }: ChatInput) {
  let body = ""
  let previousEnd = 0
  for (const { token, name, start, end } of skillReferences) {
    // The display name cannot introduce a second activation token.
    const escaped = name?.replace(/[&<>[\]]/g, character => labelEntities[character])
    body += text.slice(previousEnd, start) + (escaped ? `[${escaped}](${token})` : token)
    previousEnd = end
  }
  return joinFileReferences(body + text.slice(previousEnd), fileReferences)
}

export function replaceChatInputRange(
  draft: ChatInput,
  start: number,
  end: number,
  insertion: string,
  references: SkillReferenceRange[] = [],
): ChatInput {
  const text = draft.text.slice(0, start) + insertion + draft.text.slice(end)
  const delta = insertion.length - (end - start)
  const skillReferences = [
    ...draft.skillReferences.filter(ref => ref.end <= start),
    ...references.map(ref => ({ ...ref, start: start + ref.start, end: start + ref.end })),
    ...draft.skillReferences.filter(ref => ref.start >= end).map(ref => ({
      ...ref, start: ref.start + delta, end: ref.end + delta,
    })),
  ].filter(ref => !/\S/u.test(text.charAt(ref.start - 1)) && !/\S/u.test(text.charAt(ref.end)))
  return { ...draft, text, skillReferences }
}

export function applyChatInputEdit(draft: ChatInput, text: string, cursor: number): ChatInput {
  if (!draft.skillReferences.length || text === draft.text) return { ...draft, text }
  const before = draft.text
  // The new caret bounds the unchanged suffix when the same label appears more than once.
  let tail = 0
  const tailLimit = Math.min(before.length, text.length - cursor)
  while (tail < tailLimit && before[before.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  let start = 0
  const startLimit = Math.min(before.length - tail, cursor)
  while (start < startLimit && before[start] === text[start]) start++
  return replaceChatInputRange(draft, start, before.length - tail, text.slice(start, text.length - tail))
}

export function chatInputPreview(content: string, unnamedSkill: string) {
  const { text, fileReferences } = splitChatInput(content, unnamedSkill)
  return [text.trim(), fileReferences.map(ref => ref.label).join(" · ")].filter(Boolean).join("\n")
}

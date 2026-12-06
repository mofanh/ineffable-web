import { isAgentReportInput } from "./agent-report-turns"
import { chatEntryIdentity, type ChatEntry, type UserEntry } from "../gateway-chat-types"
import { splitChatInput } from "./chat-input-references"

export function opensConversationTurn(entry: ChatEntry): entry is UserEntry {
  return entry.role === "user" && !isAgentReportInput(entry) &&
    (entry.inputProgress?.kind ?? entry.inputMode) !== "guided" && !entry.humanInputResponse
}

export type ConversationTurnAnchor = { key: string; content: string }

export function conversationTurnAnchors(entries: readonly ChatEntry[]): ConversationTurnAnchor[] {
  const turns: ConversationTurnAnchor[] = []
  for (const entry of entries) {
    if (!opensConversationTurn(entry) || entry.timelineSeq == null || entry.timelineSeq <= 0) continue
    turns.push({ key: chatEntryIdentity(entry), content: entry.content })
  }
  return turns
}

export function turnPreview(content: string, unnamedSkill: string) {
  return splitChatInput(content, unnamedSkill).text.replace(/\s+/gu, " ").trim().slice(0, 100)
}

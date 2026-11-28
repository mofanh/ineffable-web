import { isAgentReportInput } from "./agent-report-turns"
import { chatEntryIdentity, type ChatEntry, type UserEntry } from "../gateway-chat-types"
import { splitFileReferences } from "@/lib/workspace-file-reference"

export function opensConversationTurn(entry: ChatEntry): entry is UserEntry {
  return entry.role === "user" && !isAgentReportInput(entry) &&
    (entry.inputProgress?.kind ?? entry.inputMode) !== "guided" && !entry.humanInputResponse
}

export type ConversationTurnAnchor = { key: string; preview: string }

export function conversationTurnAnchors(entries: readonly ChatEntry[]): ConversationTurnAnchor[] {
  const turns: ConversationTurnAnchor[] = []
  for (const entry of entries) {
    if (!opensConversationTurn(entry) || entry.timelineSeq == null || entry.timelineSeq <= 0) continue
    const text = splitFileReferences(entry.content).text.replace(/\s+/gu, " ").trim()
    turns.push({ key: chatEntryIdentity(entry), preview: text.slice(0, 100) })
  }
  return turns
}

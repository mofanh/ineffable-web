import type { ComponentProps, ReactNode } from "react"
import type { DshSessionList } from "./sidebar"

type Navigation = ComponentProps<typeof DshSessionList>
export function ConversationNavigation(props: {
  selectedConversationId: Navigation["selected"]
  conversations: Navigation["items"]
  onSelectConversation: Navigation["onSelect"]
  onRefreshConversations: Navigation["onRefresh"]
  onStartDirectory?: Navigation["onStartDirectory"]
}): import("react").ReactNode
export function ConversationHeading(props: {
  target?: HTMLElement | null
  conversationId: string | null
  title: string
  agentLabel?: string | null
  activity?: ReactNode
  rename?: (id: string, title: string) => Promise<void>
}): import("react").ReactNode

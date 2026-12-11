import type { ComponentProps, ReactNode } from "react"
import type { DshSessionList } from "./sidebar"

type Navigation = ComponentProps<typeof DshSessionList>
export function ConversationNavigation(props: {
  selectedConversationId: Navigation["selected"]
  conversations: Navigation["items"]
  onSelectConversation: Navigation["onSelect"]
  onStartDirectory?: Navigation["onStartDirectory"]
}): import("react").ReactNode
export function ConversationHeading(props: {
  target?: HTMLElement | null
  conversationId: string | null
  title: string
  parentConversation?: { open: () => void; title?: string }
  agentLabel?: string | null
  activity?: ReactNode
  rename?: (id: string, title: string) => Promise<void>
  exportConversation?: (mode: "markdown" | "zip") => Promise<void>
  exporting?: boolean
}): import("react").ReactNode

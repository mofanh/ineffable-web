import type { ComponentType, ReactNode } from "react"
import type { ConversationRuntimeStatus } from "@/features/chat/model/conversation-runtime-status"
import type { SidebarGeometry } from "./frame-seats"
export const DshSidebar: ComponentType<SidebarGeometry & { children: ReactNode; startSession(): void; toggleSidebar(): void }>
export const DshSessionList: ComponentType<{
  items: { id: string; title: string; updatedAt?: string | null; runtimeStatus?: ConversationRuntimeStatus | null; pinned?: boolean; archived?: boolean; runId?: string; epoch?: number; pendingNeed?: unknown }[]
  selected: string | null
  onSelect(id: string): void
  onRefresh(): void
}>

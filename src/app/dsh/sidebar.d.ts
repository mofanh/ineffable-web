import type { ComponentType } from "react"
import type { ConversationRuntimeStatus } from "@/features/chat/model/conversation-runtime-status"
import type { ConversationWorkingDirectory } from "@/lib/api/api-client"
import type { ConversationNavigationSeat, SidebarGeometry } from "./frame-seats"
export const DshSidebar: ComponentType<SidebarGeometry & { onNavigationSeat(seat: ConversationNavigationSeat | null): void; startSession(): void; toggleSidebar(): void }>
export const DshSessionList: ComponentType<{
  items: { id: string; title: string; updatedAt?: string | null; workingDirectoryId?: string | null; hasHistory?: boolean; runtimeStatus?: ConversationRuntimeStatus | null; pinned?: boolean; archived?: boolean; runId?: string; runStatus?: string; epoch?: number; pendingNeed?: unknown }[]
  selected: string | null
  onSelect(id: string): void
  onRefresh(): void
  onStartDirectory?(directory: ConversationWorkingDirectory | null): Promise<void>
}>

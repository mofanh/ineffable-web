import type { ComponentType, ReactNode } from "react"
import type { TraceRecord, TraceTurn } from "@/features/chat/model/trajectory-records"
export const TrajectoryLedger: ComponentType<{
  turns: TraceTurn[]; language: string; accessToken: string | null
  hasOlder: boolean; loading: boolean; initialLoading: boolean; loadOlder(): Promise<boolean>
  renderContextDetail(id: string, tab: string, preview: () => void): ReactNode
  focus?: { row: string; call?: string }; onSelected(cell: TraceRecord | null): void
}>

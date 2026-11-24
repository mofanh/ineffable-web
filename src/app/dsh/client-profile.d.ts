import type { ReactNode } from "react"
import type { Resources } from "@deepseek-ai/dsh-client-resources/client"

export interface FrameState {
  viewportWidth: number
  narrowExpanded: boolean
  sidebar: number
  rightbar: number | null
  rightbarShown: boolean
}
export interface ProductFrame {
  root: ReactNode
  getSnapshot(): FrameState
  subscribe(listener: () => void): () => void
  geometry(state: FrameState): { width: number; open: boolean; drawer: boolean; columns: { sidebar: number; rightbar: number } }
  toggleSidebar(): void
  showRightbar(open: boolean, fullscreen: boolean): void
  selectSession(id: string | null, title?: string): void
}

interface WorkspaceTabs {
  open(scope: string, address: string): { source: ReturnType<Resources["source"]>; release(): void }
}
export function createClientProfile(): { tabs: WorkspaceTabs | null; frame: ProductFrame | null; resources: Resources; dispose(): Promise<void> }

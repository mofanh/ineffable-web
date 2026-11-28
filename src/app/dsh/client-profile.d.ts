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
  extraViews: {
    getSnapshot(): readonly { id: string; label: string }[]
    subscribe(listener: () => void): () => void
  }
  getSnapshot(): FrameState
  subscribe(listener: () => void): () => void
  geometry(state: FrameState): { width: number; open: boolean; drawer: boolean; columns: { sidebar: number; rightbar: number } }
  toggleSidebar(): void
  showRightbar(open: boolean, fullscreen: boolean): void
  selectSession(id: string | null, title?: string): void
}

export interface WorkspaceTabs {
  select(scope: string, draft: boolean): void
  subscribe(listener: () => void): () => void
  getSnapshot(scope?: string): import("@deepseek-ai/dsh-client-ui-dockkit").LayoutState | null
  active(): import("@deepseek-ai/dsh-client-ui-dockkit").TabRecord | undefined
  activeDock(): string | undefined
  open(address: string, options?: {paneId?: string; preferNewPane?: boolean; revealIfOpened?: boolean; destination?: "sidebar" | "float"; replaceTab?: string; focus?: boolean}): void
  openGuide(paneId: string): void
  openFilesShortcut(element: Element | null): void
  canClose(tabId: string): boolean
  close(tabId: string, scope?: string, address?: string): void
  action(name: string, ...args: unknown[]): void
  restrict(workspace: string, object?: string, version?: string): void
  title(scope: string, id: string, title: string): void
  measure(rule: (paneId: import("@deepseek-ai/dsh-client-ui-dockkit").PaneId) => boolean): void
  discard(key: string): void
  promote(from: string, to: string): void
}
export function createClientProfile(): { tabs: WorkspaceTabs; frame: ProductFrame; resources: Resources; dispose(): Promise<void> }

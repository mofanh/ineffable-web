import { createContext, useContext, type RefObject, type ReactNode } from "react"

export const NewSessionAction = createContext<RefObject<(() => void) | null> | null>(null)
type ChatSelection = {
  session: string
  conversation: string | null
  draft: string | null
  readOnly: boolean
  environment: string | null
  model: string | null
  label?: string
}

// Only open details subscribe. Changing a chat setting must not rerender the frame.
export function createChatSelection() {
  let current: ChatSelection | null = null
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach(listener => listener())
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish(value: ChatSelection) {
      current = value
      notify()
      return () => {
        if (current !== value) return
        current = null
        notify()
      }
    },
  }
}

export const ConversationReturnContext = createContext<{
  selection: ReturnType<typeof createChatSelection>
  registerSidebarConversation: (id: string) => () => void
  setHasDraft: (hasDraft: boolean) => void
} | null>(null)
export type ConversationScrollRef = (element: HTMLElement | null) => void
export type ConversationNavigationSeat = { target: HTMLDivElement; bindScrollerRef: ConversationScrollRef | null }
// The chat owns the navigation portal. Its list uses the scroll handoff of the sidebar hosting it.
export const ConversationListScroller = createContext<ConversationScrollRef | null>(null)
export type SidebarGeometry = { width: number; drawer: boolean; collapsed: boolean }
type FrameContent = { sidebar: (geometry: SidebarGeometry) => ReactNode; main: ReactNode; rightbar: ReactNode; fullscreen: boolean; visible: boolean }
export const FrameSeats = createContext<FrameContent | null>(null)

export function SidebarSeat({ width, drawer, collapsed }: { width: number; drawer: boolean; collapsed: boolean }) {
  return useContext(FrameSeats)?.sidebar({ width, drawer, collapsed }) ?? null
}

export function MainSeat({ renderSlot }: { renderSlot: (name: string, props: {content: ReactNode}, options: {only: string}) => ReactNode }) {
  return <ViewOutlet.Provider value={(name, id, content) => renderSlot(name, { content }, { only: id })}>{useContext(FrameSeats)?.main}</ViewOutlet.Provider>
}

export function RightbarSeat({ width, viewportWidth, canShow }: { width: number; viewportWidth: number; canShow: boolean }) {
  const seats = useContext(FrameSeats)
  if (!seats?.rightbar) return null
  return <div hidden={!seats.visible} className="absolute inset-y-0 right-0 z-10 flex flex-col bg-background" style={{ width: seats.fullscreen || !canShow ? viewportWidth : width }}>{seats.rightbar}</div>
}

type RenderConversationView = (name: string, id: string, content: ReactNode) => ReactNode
const ViewOutlet = createContext<RenderConversationView | null>(null)
export function ConversationViewSeat({ content }: { content: ReactNode }) { return content }
export function ConversationView({ id, children }: { id: string; children?: ReactNode }) {
  const render = useContext(ViewOutlet)
  return render ? render("conversation.view", id, children ?? null) : children
}

export function Contribution({name,id,children}: {name: "conversation.session.panel.section" | "plugins.item"; id:string; children:ReactNode}) {
  const render=useContext(ViewOutlet)
  return render ? render(name,id,children) : children
}

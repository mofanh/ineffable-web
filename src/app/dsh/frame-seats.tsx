import { createContext, useContext, type CSSProperties, type ReactNode } from "react"

type FrameContent = { sidebar: ReactNode; main: ReactNode; rightbar: ReactNode; fullscreen: boolean; visible: boolean }
export const FrameSeats = createContext<FrameContent | null>(null)

export function SidebarSeat({ width, drawer, collapsed }: { width: number; drawer: boolean; collapsed: boolean }) {
  const seats = useContext(FrameSeats)
  return <div className="group h-full min-w-0" data-collapsible={collapsed && !drawer ? "icon" : undefined} style={{ "--sidebar-width": width + "px" } as CSSProperties}>{seats?.sidebar}</div>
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
export function ConversationView({ id, children }: { id: "chat" | "trajectory"; children: ReactNode }) {
  const render = useContext(ViewOutlet)
  return render ? render("conversation.view", id, children) : children
}

export function Contribution({name,id,children}: {name: "conversation.session.panel.section" | "plugins.item"; id:string; children:ReactNode}) {
  const render=useContext(ViewOutlet)
  return render ? render(name,id,children) : children
}

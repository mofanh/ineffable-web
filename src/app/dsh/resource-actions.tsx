import { createContext, useContext, type ComponentProps } from "react"
import type { FileTarget } from "./resource-address"

export type ResourceActions = {
  openResource(target: FileTarget, options?: {
    replaceTab?: string
    anchor?: string
    focus?: boolean
    origin?: { tabId: string; address: string }
  }): boolean
  compare(before: FileTarget, after: FileTarget): void
}
export const DockActions = createContext<ResourceActions | null>(null)
export const ConversationDrag = createContext<{
  enabled: boolean
  start(id: string, event: React.DragEvent<HTMLElement>): void
  end(): void
} | null>(null)

export const DocumentAnchor = createContext<((jump: (hash: string) => boolean) => void) | null>(null)

export function OpenResource({ target, onClick, disabled, ...props }: ComponentProps<"button"> & { target: FileTarget }) {
  const actions = useContext(DockActions)
  return <button {...props} type="button" disabled={disabled || !actions} onClick={event => {
    onClick?.(event)
    if (!event.defaultPrevented) actions?.openResource(target)
  }} />
}

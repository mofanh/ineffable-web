import { createContext, useContext, type AnchorHTMLAttributes } from "react"
import { Link } from "react-router-dom"
import { filePath, type FileTarget } from "./resource-address"
export type ResourceActions = {
  openLocal(target: FileTarget): void
  compare(before: FileTarget, after: FileTarget): void
}
export const DockActions = createContext<ResourceActions | null>(null)
export function MachineLink({
  target,
  children,
  className,
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "target"> & {
  target: Extract<FileTarget, { kind: "machine" }>
}) {
  const actions = useContext(DockActions)
  return (
    <Link
      to={actions ? "/chat" : filePath(target)}
      className={className}
      onClick={(event) => {
        if (
          actions &&
          event.button === 0 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault()
          actions.openLocal(target)
        }
      }}
    >
      {children}
    </Link>
  )
}

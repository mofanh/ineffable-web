import type { ReactNode } from "react"
import { ChevronDownIcon } from "lucide-react"

export function ChatProcessRowIcon({ children }: { children: ReactNode }) {
  return <span className="chat-process-row-icon" aria-hidden="true">
    <span className="chat-process-row-symbol">{children}</span>
    <ChevronDownIcon className="chat-process-row-chevron" />
  </span>
}

import type { ComponentType } from "react"
import type { TerminalController, TerminalState } from "@/features/workspace/model/sandbox-terminal"
export const TerminalBody: ComponentType<{
  useTabInfo(): { tab: { id: string; visible: boolean; actions: { openTab(): void } } }
  useTerminal(id: string): TerminalState
  useTheme(
    fn: (theme: { fontFamilies: { terminal: string }; fontSizes: { terminal: number } }) => unknown,
  ): unknown
  view(id: string): TerminalController
  t(key: string, params?: Record<string, string>): string
}>

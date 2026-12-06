import type { ReactNode, ComponentType } from "react"
export const MarkdownDelegateProvider: ComponentType<{ children: ReactNode; openFile(path: string): void }>
export const documentClass: string
export function parseDocument(text: string, workspace?: string): { tree: unknown; links: Map<string, string> }
export function renderDocument(parsed: ReturnType<typeof parseDocument>, labels: {code: {copyLabel: string; copiedLabel: string; toolbarLabels: {codeLabel: string; wrapLabel: string; unwrapLabel: string}}; footnotes: string}, resolveImage: (path: string) => string | undefined): ReactNode

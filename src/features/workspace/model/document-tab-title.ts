import { createContext, useContext, useLayoutEffect } from "react"

export const DocumentTitle = createContext<((value: string) => void) | null>(null)
export function useDocumentTitle(value?: string) {
  const report = useContext(DocumentTitle)
  useLayoutEffect(() => { if (value) report?.(value) }, [report, value])
}

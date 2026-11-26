import { DocumentBook, DocumentEditors } from "@/features/workspace/model/document-editors"
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { FullPageLoading } from "@/components/app/route-loading"
import { useAuthSession } from "@/features/auth/app-session"
import { registerWorkspaceDocuments } from "@/features/workspace/api/workspace-resource-provider"
import { createClientProfile } from "./client-profile.js"

const WorkbenchProfile = createContext<ReturnType<typeof createClientProfile> | null>(null)

export function WorkbenchProfileProvider({ children }: { children: ReactNode }) {
  const { currentSessionId, currentUser } = useAuthSession()
  if (!currentSessionId || !currentUser) return <FullPageLoading />
  return <LoginWorkbench key={JSON.stringify([currentSessionId, currentUser.id])}>{children}</LoginWorkbench>
}

function LoginWorkbench({ children }: { children: ReactNode }) {
  const { accessToken, currentSessionId } = useAuthSession()
  const [book] = useState(() => new DocumentEditors())
  useLayoutEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (book.dirty) { e.preventDefault(); e.returnValue = "" } }
    window.addEventListener("beforeunload", warn)
    return () => { window.removeEventListener("beforeunload", warn); book.dispose() }
  }, [book])
  const credentials = useRef({ accessToken, currentSessionId })
  const [profile, setProfile] = useState<ReturnType<typeof createClientProfile> | null>(null)
  useLayoutEffect(() => {
    credentials.current = { accessToken, currentSessionId }
  }, [accessToken, currentSessionId])
  useLayoutEffect(() => {
    const next = createClientProfile()
    registerWorkspaceDocuments(next.resources, () =>
      credentials.current.currentSessionId === currentSessionId ? credentials.current.accessToken : null, book
    )
    setProfile(next)
    return () => { void next.dispose() }
  }, [currentSessionId, book])
  return profile && <DocumentBook.Provider value={book}><WorkbenchProfile.Provider value={profile}>{children}</WorkbenchProfile.Provider></DocumentBook.Provider>
}

export function useWorkbenchProfile() {
  const profile = useContext(WorkbenchProfile)
  if (!profile) throw new Error("Workbench profile is not mounted")
  return profile
}

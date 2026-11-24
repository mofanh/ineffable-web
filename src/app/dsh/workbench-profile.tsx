import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useAuthSession } from "@/features/auth/app-session"
import { registerWorkspaceDocuments } from "@/features/workspace/api/workspace-resource-provider"
import { createClientProfile } from "./client-profile.js"

const WorkbenchProfile = createContext<ReturnType<typeof createClientProfile> | null>(null)

export function WorkbenchProfileProvider({ children }: { children: ReactNode }) {
  const { accessToken, currentSessionId } = useAuthSession()
  const credentials = useRef({ accessToken, currentSessionId })
  const [profile, setProfile] = useState<ReturnType<typeof createClientProfile> | null>(null)
  useLayoutEffect(() => {
    credentials.current = { accessToken, currentSessionId }
  }, [accessToken, currentSessionId])
  useLayoutEffect(() => {
    const next = createClientProfile()
    registerWorkspaceDocuments(next.resources, () =>
      credentials.current.currentSessionId === currentSessionId ? credentials.current.accessToken : null
    )
    setProfile(next)
    return () => { void next.dispose() }
  }, [currentSessionId])
  return profile && <WorkbenchProfile.Provider value={profile}>{children}</WorkbenchProfile.Provider>
}

export function useWorkbenchProfile() {
  const profile = useContext(WorkbenchProfile)
  if (!profile) throw new Error("Workbench profile is not mounted")
  return profile
}

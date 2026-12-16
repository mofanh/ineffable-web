import * as React from "react"
import { addConversationDirectory, archiveDirectoryConversations, forkConversationHistory, saveSidebarAction, type SidebarAction } from "@/features/chat/api/conversation-sidebar"
import { renameConversation as persistConversationTitle } from "@/lib/api/api-client"
import type { ConversationWorkingDirectory, PermissionDefault, SandboxPermissionOverride } from "@/lib/api/api-client"
import { Navigate, useLocation } from "react-router-dom"

import { FullPageLoading } from "@/components/app/route-loading"
import {
  fetchMe,
  loginUser,
  logoutUser,
  refreshToken as refreshAuthToken,
  registerUser,
  type AppUser,
  type AuthTokenPair,
} from "@/features/auth/api/auth-api"
import {
  createConversation,
  getConversation,
  listConversations,
  type Conversation,
} from "@/features/chat/api/chat-api"
import {
  reconcileConversationSelection,
  shouldApplyConversationListRefresh,
} from "@/features/chat/model/conversation-selection"
import { type Workspace } from "@/features/workspace/api/workspace-api"
import { defaultPath } from "@/routes/navigation"
import { i18n } from "@/lib/i18n/i18n"
import {
  getReturnPath,
  rememberReturnPath,
  type ReturnRouteState,
} from "@/lib/app/return-route"
import { clearApiResourceCache } from "@/lib/app/use-api-resource"
import { ApiRequestError, normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import {
  captureAuthSession,
  ensureAuthSessionFresh,
  getAccessTokenRefreshDelay,
  registerAuthSessionRuntime,
  type AuthSessionSnapshot,
} from "@/lib/api/auth-session-runtime"

export type SessionStatus = "loading" | "authenticated" | "unauthenticated"
const CONVERSATION_LIST_PAGE = 100
type ConversationPageLink = { offset: number; cursor?: string; hasActive: boolean }

function nextConversationPage(response: Awaited<ReturnType<typeof listConversations>>, offset: number): ConversationPageLink | null {
  const count = response.conversations.length
  if (!(response.has_more ?? count >= CONVERSATION_LIST_PAGE) || count === 0) return null
  return {
    offset: offset + count,
    cursor: response.next_cursor ?? undefined,
    // Older Gateways also put all unarchived rows before the first archived row.
    hasActive: response.has_more_active ?? response.conversations.every(row => row.status !== "archived"),
  }
}

function appendUnlistedConversations(current: Conversation[], additional: Conversation[]) {
  const known = new Set(current.map(item => item.id))
  return [...current, ...additional.filter(item => !known.has(item.id))]
}

type AuthSessionContextValue = {
  status: SessionStatus
  accessToken: string | null
  refreshToken: string | null
  currentSessionId: string | null
  currentUser: AppUser | null
  isBootstrapping: boolean
  login: (payload: { email: string; password: string }) => Promise<void>
  register: (payload: {
    email: string
    display_name: string
    password: string
    email_verification_code: string
  }) => Promise<void>
  logout: () => Promise<void>
  refreshAppData: (options?: { fresh?: boolean }) => Promise<boolean>
}

type WorkspaceSessionContextValue = {
  workspaces: Workspace[]
  selectedWorkspaceId: string | null
  currentWorkspace: Workspace | null
  selectWorkspace: (workspaceId: string) => Promise<void>
}

type CreateConversationOptions = {
  select?: boolean
  workingDirectoryId?: string
  readOnly?: boolean
  sandboxPermission?: SandboxPermissionOverride
  permissionDefault?: PermissionDefault
}

type DirectoryMove = { target: string | null; phase: "moving" | "unconfirmed" }
type ConversationAction = SidebarAction | { action: "verify_move" }

type ConversationSessionContextValue = {
  conversations: Conversation[]
  currentSubagent: Conversation | null
  workingDirectories: ConversationWorkingDirectory[]
  registerDirectory: (directory: Parameters<typeof addConversationDirectory>[1]) => Promise<ConversationWorkingDirectory>
  manuallyUnreadRun: string | null
  hasMoreActiveConversations: boolean
  loadMoreActiveConversations: () => Promise<boolean>
  currentConversationId: string | null
  selectionVersion: number
  refreshConversations: (options?: { preserveSelection?: boolean }) => Promise<void>
  updateSidebar: (conversationId: string, action: ConversationAction) => Promise<void>
  directoryMoves: ReadonlyMap<string, DirectoryMove>
  directoryBlocked: (conversationId: string | null) => boolean
  archiveDirectory: (directory: string | null) => Promise<number>
  renameConversation: (conversationId: string, title: string) => Promise<void>
  createConversation: (title: string, options?: CreateConversationOptions) => Promise<Conversation>
  forkConversation: (conversationId: string, messageSeq?: number) => Promise<Conversation>
  getConversationSelectionIdentity: () => { sessionId: string | null; version: number }
  selectConversation: (conversationId: string | null, replaceDraft?: boolean) => void
  restoreConversation: (id: string | null, verified?: Conversation) => void
}

type AppSessionContextValue = AuthSessionContextValue &
  WorkspaceSessionContextValue &
  ConversationSessionContextValue

const STORAGE_KEYS = {
  accessToken: "ineffable.auth.access_token",
  refreshToken: "ineffable.auth.refresh_token",
  accessExpiresAt: "ineffable.auth.access_expires_at",
  refreshExpiresAt: "ineffable.auth.refresh_expires_at",
  sessionId: "ineffable.auth.session_id",
  workspaceId: "ineffable.auth.workspace_id",
  conversationId: "ineffable.chat.conversation_id",
  newConversationDraft: "ineffable.chat.new_conversation_draft",
}
const AUTH_REFRESH_LOCK_NAME = "ineffable.auth.refresh"

const AuthSessionContext = React.createContext<AuthSessionContextValue | null>(
  null,
)
const WorkspaceSessionContext =
  React.createContext<WorkspaceSessionContextValue | null>(null)
const ConversationSessionContext =
  React.createContext<ConversationSessionContextValue | null>(null)

function readStorage(key: string) {
  if (typeof window === "undefined") {
    return ""
  }

  return window.localStorage.getItem(key) ?? ""
}

function writeStorage(key: string, value: string | null) {
  if (typeof window === "undefined") {
    return
  }

  if (value) {
    window.localStorage.setItem(key, value)
    return
  }

  window.localStorage.removeItem(key)
}

function readStoredNumber(key: string) {
  const value = Number(readStorage(key))
  return Number.isFinite(value) && value > 0 ? value : null
}

function readStoredAuthSnapshot(): AuthSessionSnapshot {
  return {
    sessionId: readStorage(STORAGE_KEYS.sessionId) || null,
    accessToken: readStorage(STORAGE_KEYS.accessToken) || null,
    refreshToken: readStorage(STORAGE_KEYS.refreshToken) || null,
    accessExpiresAt: readStoredNumber(STORAGE_KEYS.accessExpiresAt),
    refreshExpiresAt: readStoredNumber(STORAGE_KEYS.refreshExpiresAt),
  }
}

async function runAuthRefreshExclusive<T>(
  run: () => Promise<T>,
  sessionId?: string | null,
): Promise<T> {
  if (typeof navigator === "undefined" || !navigator.locks) {
    return run()
  }
  return await navigator.locks.request(`${AUTH_REFRESH_LOCK_NAME}:${sessionId ?? "unknown"}`, run)
}

function getWorkspaceType(workspace: Workspace) {
  return workspace.workspace_type || "team"
}

function chooseWorkspaceId(
  workspaces: Workspace[],
  preferredWorkspaceId?: string | null,
  backendWorkspaceId?: string | null,
) {
  const findWorkspace = (workspaceId?: string | null) =>
    workspaceId
      ? (workspaces.find((workspace) => workspace.id === workspaceId) ?? null)
      : null

  return (
    findWorkspace(preferredWorkspaceId)?.id ||
    findWorkspace(backendWorkspaceId)?.id ||
    workspaces.find((workspace) => getWorkspaceType(workspace) === "personal")
      ?.id ||
    workspaces.find((workspace) => getWorkspaceType(workspace) === "team")
      ?.id ||
    null
  )
}

// Polling returns fresh JSON objects. Compare complete rows in display order,
// including nested run and admission state that can change without a new timestamp.
function sameRow(previous: Conversation | ConversationWorkingDirectory | null, next: typeof previous) {
  return previous === next || (previous?.id === next?.id && JSON.stringify(previous) === JSON.stringify(next))
}

function reuseUnchangedRows<T extends Conversation | ConversationWorkingDirectory>(previous: T[], next: T[]): T[] {
  return previous.length === next.length && next.every((row, index) =>
    sameRow(previous[index], row)
  ) ? previous : next
}

export function AppSessionProvider({
  children, onConversationNavigation,
}: {
  children: React.ReactNode
  onConversationNavigation?: (id: string | null, replaceDraft?: boolean) => void
}) {
  const [status, setStatus] = React.useState<SessionStatus>("loading")
  const [accessToken, setAccessToken] = React.useState<string | null>(
    () => readStorage(STORAGE_KEYS.accessToken) || null,
  )
  const [refreshToken, setRefreshToken] = React.useState<string | null>(
    () => readStorage(STORAGE_KEYS.refreshToken) || null,
  )
  const [accessExpiresAt, setAccessExpiresAt] = React.useState<number | null>(
    () => readStoredNumber(STORAGE_KEYS.accessExpiresAt),
  )
  const [currentSessionId, setCurrentSessionId] = React.useState<string | null>(
    () => readStorage(STORAGE_KEYS.sessionId) || null,
  )
  const [currentUser, setCurrentUser] = React.useState<AppUser | null>(null)
  const [workspaces, setWorkspaces] = React.useState<Workspace[]>([])
  const [conversations, setConversations] = React.useState<Conversation[]>([])
  const [selectedSubagent, setSelectedSubagent] = React.useState<Conversation | null>(null)
  const conversationsRef = React.useRef(conversations)
  React.useLayoutEffect(() => { conversationsRef.current = conversations }, [conversations])
  const recentConversationIds = React.useRef(new Set<string>())
  const observationOffset = React.useRef(0)
  const [workingDirectories, setWorkingDirectories] = React.useState<ConversationWorkingDirectory[]>([])
  const [hasMoreActiveConversations, setHasMoreActiveConversations] = React.useState(false)
  const nextActiveConversationPageRef = React.useRef<ConversationPageLink | null>(null)
  const hasLoadedEarlierConversations = React.useRef(false)
  const loadMoreRequest = React.useRef<Promise<boolean> | null>(null)
  const [manualUnread, setManualUnread] = React.useState<{ key: string; selectionVersion: number } | null>(null)
  const [selection, setSelection] = React.useState(() => ({
    workspaceId: readStorage(STORAGE_KEYS.workspaceId) || null,
    conversationId: readStorage(STORAGE_KEYS.conversationId) || null,
    version: 0,
  }))
  const { workspaceId: currentWorkspaceId, conversationId: currentConversationId, version: selectionVersion } = selection
  const [isBootstrapping, setIsBootstrapping] = React.useState(false)
  const hydrationRef = React.useRef<{ generation: number; pending: number; initialized: boolean } | null>(null)
  const refreshAppDataPromiseRef = React.useRef<Promise<boolean> | null>(null)
  const initialBootstrapStartedRef = React.useRef(false)
  const conversationSelectionRef = React.useRef(selection)
  const updateConversationSelection = React.useCallback((
    patch: Partial<{ workspaceId: string | null; conversationId: string | null }>,
    explicitIntent = false,
  ) => {
    const current = conversationSelectionRef.current
    const next = { ...current, ...patch }
    if (!explicitIntent && next.workspaceId === current.workspaceId && next.conversationId === current.conversationId) return
    // One selection snapshot owns both the synchronous fence and its React
    // projection. Automatic replacement and explicit same-value selection must
    // both invalidate work bound to the previous selection.
    next.version = current.version + 1
    conversationSelectionRef.current = next
    setSelection(next)
  }, [])
  const conversationRefreshRequestRef = React.useRef(0)
  const pendingSidebarActions = React.useRef(new Map<string, Promise<void>>())
  const [directoryMoves, setDirectoryMoves] = React.useState<ReadonlyMap<string, DirectoryMove>>(new Map())
  const directoryMovesRef = React.useRef(directoryMoves)
  const directoryBlocked = React.useCallback((id: string | null) => !!id && directoryMovesRef.current.has(id), [])
  const changeDirectoryMove = React.useCallback((id: string, move: DirectoryMove | null) => {
    const next = new Map(directoryMovesRef.current)
    if (move) next.set(id, move)
    else next.delete(id)
    directoryMovesRef.current = next
    setDirectoryMoves(next)
  }, [])
  const sessionGenerationRef = React.useRef(0)
  const sessionIdentityRef = React.useRef(currentSessionId)

  const isCurrentSession = React.useCallback((generation: number, identity: string | null) =>
    generation === sessionGenerationRef.current && identity === sessionIdentityRef.current &&
    identity === (readStorage(STORAGE_KEYS.sessionId) || null), [])

  const invalidateSession = React.useCallback((identity: string | null) => {
    if (sessionIdentityRef.current && identity !== sessionIdentityRef.current) window.dispatchEvent(new CustomEvent("ineffable:session-ended", { detail: sessionIdentityRef.current }))
    sessionGenerationRef.current += 1
    directoryMovesRef.current = new Map()
    setDirectoryMoves(directoryMovesRef.current)
    sessionIdentityRef.current = identity
    conversationRefreshRequestRef.current += 1
    updateConversationSelection({ workspaceId: null, conversationId: null }, true)
    refreshAppDataPromiseRef.current = null
    hydrationRef.current = null
    clearApiResourceCache()
    setIsBootstrapping(false)
    setCurrentUser(null)
    setWorkspaces([])
    setConversations([])
    setSelectedSubagent(null)
    setWorkingDirectories([])
    setManualUnread(null)
    setHasMoreActiveConversations(false)
    nextActiveConversationPageRef.current = null
    hasLoadedEarlierConversations.current = false
    recentConversationIds.current.clear()
    observationOffset.current = 0
    loadMoreRequest.current = null
    writeStorage(STORAGE_KEYS.workspaceId, null)
    writeStorage(STORAGE_KEYS.conversationId, null)
    writeStorage(STORAGE_KEYS.newConversationDraft, null)
  }, [updateConversationSelection])

  const clearSession = React.useCallback(() => {
    invalidateSession(null)
    setStatus("unauthenticated")
    setAccessToken(null)
    setRefreshToken(null)
    setAccessExpiresAt(null)
    setCurrentSessionId(null)
    setCurrentUser(null)
    setWorkspaces([])
    setConversations([])
    setSelectedSubagent(null)
    setWorkingDirectories([])
    writeStorage(STORAGE_KEYS.accessToken, null)
    writeStorage(STORAGE_KEYS.refreshToken, null)
    writeStorage(STORAGE_KEYS.accessExpiresAt, null)
    writeStorage(STORAGE_KEYS.refreshExpiresAt, null)
    writeStorage(STORAGE_KEYS.sessionId, null)
    writeStorage(STORAGE_KEYS.workspaceId, null)
    writeStorage(STORAGE_KEYS.conversationId, null)
    writeStorage(STORAGE_KEYS.newConversationDraft, null)
  }, [invalidateSession])

  const persistTokens = React.useCallback(
    (tokens: AuthTokenPair) => {
      if (sessionIdentityRef.current !== tokens.session_id) invalidateSession(tokens.session_id)
      setAccessToken(tokens.access_token)
      setRefreshToken(tokens.refresh_token)
      setAccessExpiresAt(tokens.access_expires_at)
      sessionIdentityRef.current = tokens.session_id
      setCurrentSessionId(tokens.session_id)
      writeStorage(STORAGE_KEYS.refreshToken, tokens.refresh_token)
      writeStorage(STORAGE_KEYS.accessExpiresAt, String(tokens.access_expires_at))
      writeStorage(
        STORAGE_KEYS.refreshExpiresAt,
        String(tokens.refresh_expires_at),
      )
      writeStorage(STORAGE_KEYS.sessionId, tokens.session_id)
      writeStorage(STORAGE_KEYS.accessToken, tokens.access_token)
    },
    [invalidateSession],
  )

  // Keep the adapter identity across StrictMode's effect replay. A genuinely
  // new provider still gets a different identity and fences old requests.
  const authRuntimeAdapter = React.useMemo(
    () => ({
        getSnapshot: readStoredAuthSnapshot,
        refresh: async (currentRefreshToken: string) =>
          (await refreshAuthToken(currentRefreshToken)).tokens,
        onRefreshed: persistTokens,
        onExpired: clearSession,
        runRefreshExclusive: runAuthRefreshExclusive,
        shouldExpireOnRefreshError: (error: unknown) =>
          error instanceof ApiRequestError &&
          error.status === 401,
      }),
    [clearSession, persistTokens],
  )
  React.useLayoutEffect(() => registerAuthSessionRuntime(authRuntimeAdapter), [authRuntimeAdapter])

  const refreshConversations = React.useCallback(
    async (
      _workspaceIdOverride?: string | null,
      tokenOverride?: string | null,
      preserveSelection = false,
    ) => {
      const token = tokenOverride ?? accessToken
      if (!captureAuthSession(token)()) return false
      const generation = sessionGenerationRef.current
      const identity = sessionIdentityRef.current
      const requestId = ++conversationRefreshRequestRef.current
      const selectionVersionAtRequest =
        conversationSelectionRef.current.version

      if (!token) {
        setConversations([])
        setSelectedSubagent(null)
        setWorkingDirectories([])
        setHasMoreActiveConversations(false)
        nextActiveConversationPageRef.current = null
        loadMoreRequest.current = null
        updateConversationSelection({ conversationId: null })
        writeStorage(STORAGE_KEYS.conversationId, null)
        return false
      }

      const selected = conversationSelectionRef.current.conversationId
      const earlier = hasLoadedEarlierConversations.current
        ? conversationsRef.current.filter(row => row.id !== selected && !recentConversationIds.current.has(row.id))
        : []
      const start = earlier.length ? observationOffset.current % earlier.length : 0
      const observedIds = earlier.slice(start, start + CONVERSATION_LIST_PAGE).map(row => row.id)
      const response = await listConversations(token, {
        limit: CONVERSATION_LIST_PAGE,
        offset: 0,
        observedIds,
      })
      if (
        !isCurrentSession(generation, identity) ||
        !shouldApplyConversationListRefresh({
          requestId,
          latestRequestId: conversationRefreshRequestRef.current,
          selectionVersionAtRequest,
          currentSelectionVersion: conversationSelectionRef.current.version,
        })
      ) {
        return false
      }

      let items = response.conversations
      const nextPage = nextConversationPage(response, 0)
      const nextActivePage = nextPage?.hasActive ? nextPage : null
      let inaccessible: string | null = null
      let child: Conversation | null = null
      if (selected && !items.some(item => item.id === selected)) {
        try {
          const detail = await getConversation(token, selected)
          if (detail.id === selected) {
            if (detail.subagent_parent_id) child = detail
            else if (nextPage || hasLoadedEarlierConversations.current) items = [...items, detail]
          }
        } catch (error) {
          if (!(error instanceof ApiRequestError && (error.status === 403 || error.status === 404))) throw error
          inaccessible = selected
        }
        if (!isCurrentSession(generation, identity) || requestId !== conversationRefreshRequestRef.current ||
            selectionVersionAtRequest !== conversationSelectionRef.current.version) return false
      }
      const keepEarlier = hasLoadedEarlierConversations.current && nextActivePage !== null
      hasLoadedEarlierConversations.current = keepEarlier
      // A complete active head supersedes previous pages and any in-flight continuation.
      if (!nextActivePage) loadMoreRequest.current = null
      recentConversationIds.current = new Set(response.conversations.map(row => row.id))
      if (response.observed_conversations) observationOffset.current = start + observedIds.length
      setConversations(previous => {
        if (!keepEarlier) return reuseUnchangedRows(previous, items)
        const headIds = new Set(items.map(row => row.id))
        const watched = new Set(response.observed_conversations ? observedIds : [])
        const observed = new Map(response.observed_conversations?.map(row => [row.id, row]))
        const next = [...items]
        for (const row of previous) {
          if (row.id === inaccessible || headIds.has(row.id)) continue
          const latest = watched.has(row.id) ? observed.get(row.id) : row
          if (latest) next.push(latest)
        }
        return reuseUnchangedRows(previous, next)
      })
      setWorkingDirectories(previous => reuseUnchangedRows(previous, response.working_directories ?? []))
      setSelectedSubagent(previous => sameRow(previous, child) ? previous : child)
      if (!keepEarlier && !loadMoreRequest.current) {
        nextActiveConversationPageRef.current = nextActivePage
        setHasMoreActiveConversations(nextActivePage !== null)
      }
      // Explicit navigation owns the next selection, including an empty account’s first chat.
      if (preserveSelection) return true
      const nextId = reconcileConversationSelection({
        currentConversationId: conversationSelectionRef.current.conversationId,
        availableConversationIds: child ? [...items.map(item => item.id), child.id] : items.map(item => item.id),
        preserveNewConversationDraft:
          readStorage(STORAGE_KEYS.newConversationDraft) === "true",
      })
      updateConversationSelection({ conversationId: nextId })
      writeStorage(STORAGE_KEYS.conversationId, nextId)
      return true
    },
    [accessToken, isCurrentSession, updateConversationSelection],
  )

  const hydrateWithToken = React.useCallback(
    async (token: string) => {
      const generation = sessionGenerationRef.current
      const identity = sessionIdentityRef.current
      if (!isCurrentSession(generation, identity)) return
      if (hydrationRef.current?.generation !== generation) {
        hydrationRef.current = { generation, pending: 0, initialized: false }
      }
      const hydration = hydrationRef.current
      hydration.pending += 1
      setIsBootstrapping(true)
      try {
        const me = await fetchMe(token)
        if (!isCurrentSession(generation, identity)) return
        const nextWorkspaces = me.workspaces

        setCurrentUser(me.user)
        setWorkspaces(nextWorkspaces)

        // A refresh must not silently move an existing execution selection to another space.
        const nextWorkspaceId = conversationSelectionRef.current.workspaceId ?? chooseWorkspaceId(
          nextWorkspaces,
          conversationSelectionRef.current.workspaceId,
          me.current_workspace_id,
        )

        updateConversationSelection({ workspaceId: nextWorkspaceId })
        writeStorage(STORAGE_KEYS.workspaceId, nextWorkspaceId)
        setStatus("authenticated")

        let applied = await refreshConversations(nextWorkspaceId, token)
        // An explicit selection may supersede the first list. Reconcile its current
        // snapshot once; a newer hydration owns its own reconciliation instead.
        if (!applied && !hydration.initialized && hydration.pending === 1 && isCurrentSession(generation, identity)) {
          applied = await refreshConversations(nextWorkspaceId, token)
        }
        if (applied) hydration.initialized = true
      } finally {
        hydration.pending -= 1
        // Every entry uses this hydration boundary; an older account cannot settle it.
        if (hydrationRef.current === hydration && isCurrentSession(generation, identity)) {
          setIsBootstrapping(hydration.pending > 0)
          // Finishing a failed/stale request is not a successful first hydration.
          // Keep the existing loading/retry route until a current list was applied;
          // subsequent refresh failures must preserve the already initialized UI.
          if (hydration.pending === 0 && !hydration.initialized) setStatus("loading")
        }
      }
    },
    [refreshConversations, isCurrentSession, updateConversationSelection],
  )

  const refreshAppData = React.useCallback((options?: { fresh?: boolean }): Promise<boolean> => {
    if (!captureAuthSession(accessToken)()) return Promise.resolve(false)
    if (refreshAppDataPromiseRef.current) {
      return options?.fresh ? refreshAppDataPromiseRef.current.then(() => refreshAppData()) : refreshAppDataPromiseRef.current
    }

    const generation = sessionGenerationRef.current
    const identity = sessionIdentityRef.current
    const run = (async () => {
      if (!accessToken) {
        clearSession()
        return false
      }

      try {
        await hydrateWithToken(accessToken)
        return isCurrentSession(generation, identity)
      } catch {
        if (!isCurrentSession(generation, identity)) return false
        if (!readStorage(STORAGE_KEYS.accessToken)) {
          clearSession()
        } else {
          setStatus(current => current === "authenticated" ? current : "loading")
        }
        return false
      }
    })()

    const trackedRun = run.finally(() => {
      if (refreshAppDataPromiseRef.current === trackedRun) {
        refreshAppDataPromiseRef.current = null
      }
    })

    refreshAppDataPromiseRef.current = trackedRun

    return refreshAppDataPromiseRef.current
  }, [accessToken, clearSession, hydrateWithToken, isCurrentSession])

  React.useEffect(() => {
    if (initialBootstrapStartedRef.current) {
      return
    }
    initialBootstrapStartedRef.current = true
    void refreshAppData()
  }, [refreshAppData])

  React.useEffect(() => {
    if (status !== "authenticated" || !accessToken || !refreshToken) {
      return
    }

    const delay = getAccessTokenRefreshDelay(accessExpiresAt)
    if (delay === null) {
      return
    }

    const timerId = window.setTimeout(() => {
      void ensureAuthSessionFresh()
    }, delay)
    return () => window.clearTimeout(timerId)
  }, [accessExpiresAt, accessToken, refreshToken, status])

  React.useEffect(() => {
    if (status === "unauthenticated") {
      return
    }

    function refreshWhenActive() {
      if (document.visibilityState === "visible") {
        void ensureAuthSessionFresh()
        if (status === "loading") {
          void refreshAppData()
        }
      }
    }

    window.addEventListener("focus", refreshWhenActive)
    window.addEventListener("online", refreshWhenActive)
    document.addEventListener("visibilitychange", refreshWhenActive)
    return () => {
      window.removeEventListener("focus", refreshWhenActive)
      window.removeEventListener("online", refreshWhenActive)
      document.removeEventListener("visibilitychange", refreshWhenActive)
    }
  }, [refreshAppData, status])

  React.useEffect(() => {
    if (status !== "loading" || !accessToken) {
      return
    }

    const retryId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshAppData()
      }
    }, 10_000)
    return () => window.clearInterval(retryId)
  }, [accessToken, refreshAppData, status])

  React.useEffect(() => {
    async function syncAuthStorage(event: StorageEvent) {
      if (event.key !== STORAGE_KEYS.accessToken) {
        return
      }

      const nextAccessToken = readStorage(STORAGE_KEYS.accessToken) || null
      if (!nextAccessToken) {
        clearSession()
        return
      }

      const nextRefreshToken = readStorage(STORAGE_KEYS.refreshToken) || null
      const nextSessionId = readStorage(STORAGE_KEYS.sessionId) || null
      const nextAccessExpiresAt = readStoredNumber(STORAGE_KEYS.accessExpiresAt)
      if (sessionIdentityRef.current !== nextSessionId) {
        invalidateSession(nextSessionId)
        setStatus("loading")
      }
      const generation = sessionGenerationRef.current
      setAccessToken(nextAccessToken)
      setRefreshToken(nextRefreshToken)
      sessionIdentityRef.current = nextSessionId
      setCurrentSessionId(nextSessionId)
      setAccessExpiresAt(nextAccessExpiresAt)

      try {
        await hydrateWithToken(nextAccessToken)
      } catch {
        if (!isCurrentSession(generation, nextSessionId)) return
        if (!readStorage(STORAGE_KEYS.accessToken)) {
          clearSession()
        }
      }
    }

    window.addEventListener("storage", syncAuthStorage)
    return () => window.removeEventListener("storage", syncAuthStorage)
  }, [clearSession, hydrateWithToken, invalidateSession, isCurrentSession])

  const login = React.useCallback(
    async (payload: { email: string; password: string }) => {
      const generation = ++sessionGenerationRef.current
      const identity = sessionIdentityRef.current
      const response = await loginUser(payload)
      if (!isCurrentSession(generation, identity)) return
      persistTokens(response.tokens)
      setCurrentUser(response.user)
      setStatus("authenticated")
      await hydrateWithToken(response.tokens.access_token)
    },
    [hydrateWithToken, persistTokens, isCurrentSession],
  )

  const register = React.useCallback(
    async (payload: {
      email: string
      display_name: string
      password: string
      email_verification_code: string
    }) => {
      const generation = ++sessionGenerationRef.current
      const identity = sessionIdentityRef.current
      const response = await registerUser(payload)
      if (!isCurrentSession(generation, identity)) return
      persistTokens(response.tokens)
      setCurrentUser(response.user)
      setStatus("authenticated")
      await hydrateWithToken(response.tokens.access_token)
    },
    [hydrateWithToken, persistTokens, isCurrentSession],
  )

  const logout = React.useCallback(async () => {
    const ownsSession = captureAuthSession(accessToken, currentSessionId ?? undefined)
    if (!ownsSession()) return
    const generation = sessionGenerationRef.current
    const identity = sessionIdentityRef.current
    if (accessToken) {
      try {
        await logoutUser(accessToken, currentWorkspaceId)
      } catch {
        // Ignore logout transport failures and clear local state anyway.
      }
    }

    if (ownsSession() && isCurrentSession(generation, identity)) clearSession()
  }, [accessToken, clearSession, currentWorkspaceId, currentSessionId, isCurrentSession])

  const selectWorkspace = React.useCallback(async (workspaceId: string) => {
    updateConversationSelection({ workspaceId }, true)
    writeStorage(STORAGE_KEYS.workspaceId, workspaceId)
  }, [updateConversationSelection])

  const createConversationForWorkspace = React.useCallback(
    async (title: string, options?: CreateConversationOptions) => {
      if (!accessToken) {
        throw new Error(i18n.t("common.sessionExpired.signedOut"))
      }

      const generation = sessionGenerationRef.current
      const sessionIdentity = sessionIdentityRef.current
      const selectionVersion = conversationSelectionRef.current.version
      const conversation = await createConversation(accessToken, {
        title,
        working_directory_id: options?.workingDirectoryId,
        ...(options?.permissionDefault ?? (options?.readOnly ? { read_only: true } : options?.sandboxPermission)),
      })

      if (generation !== sessionGenerationRef.current || sessionIdentity !== sessionIdentityRef.current) {
        throw new Error(i18n.t("common.sessionExpired.signedOut"))
      }

      setConversations((current) => {
        const next = [
          conversation,
          ...current.filter((item) => item.id !== conversation.id),
        ]
        return next
      })
      if (options?.select !== false && selectionVersion === conversationSelectionRef.current.version) {
        updateConversationSelection({ conversationId: conversation.id }, true)
        writeStorage(STORAGE_KEYS.conversationId, conversation.id)
        writeStorage(STORAGE_KEYS.newConversationDraft, null)
        onConversationNavigation?.(conversation.id, true)
      }
      return conversation
    },
    [accessToken, updateConversationSelection, onConversationNavigation],
  )

  const restoreConversation = React.useCallback(
    (conversationId: string | null, verified?: Conversation) => {
      if (verified && verified.id === conversationId) {
        if (verified.subagent_parent_id) setSelectedSubagent(verified)
        else setConversations(items => items.some(item => item.id === conversationId) ? items : [...items, verified])
      }
      updateConversationSelection({ conversationId }, true)
      writeStorage(STORAGE_KEYS.conversationId, conversationId)
      writeStorage(
        STORAGE_KEYS.newConversationDraft,
        conversationId == null ? "true" : null,
      )
    },
    [updateConversationSelection],
  )

  const selectConversation = React.useCallback((id: string | null, replaceDraft?: boolean) => {
    restoreConversation(id)
    onConversationNavigation?.(id, replaceDraft)
  }, [restoreConversation, onConversationNavigation])

  const refreshConversationList = React.useCallback(
    async (options?: { preserveSelection?: boolean }) => {
      await refreshConversations(undefined, undefined, options?.preserveSelection)
    },
    [refreshConversations],
  )
  const loadMoreActiveConversations = React.useCallback(async () => {
    if (loadMoreRequest.current) return loadMoreRequest.current
    const page = nextActiveConversationPageRef.current
    if (!accessToken || !page) return false
    const generation = sessionGenerationRef.current
    const identity = sessionIdentityRef.current
    const ownsPage = () => isCurrentSession(generation, identity) && nextActiveConversationPageRef.current === page
    const request = listConversations(accessToken, {
      limit: CONVERSATION_LIST_PAGE,
      cursor: page.cursor,
      offset: page.cursor ? undefined : page.offset,
    }).then(response => {
      if (!ownsPage()) return false
      hasLoadedEarlierConversations.current = true
      const nextPage = nextConversationPage(response, page.offset)
      const continuation = nextPage?.hasActive && (!nextPage.cursor || nextPage.cursor !== page.cursor) ? nextPage : null
      nextActiveConversationPageRef.current = continuation
      setHasMoreActiveConversations(continuation !== null)
      setConversations(items => appendUnlistedConversations(items, response.conversations))
      return continuation !== null
    }, error => {
      if (ownsPage()) notify.error({ title: normalizeAppError(error).message })
      return false
    }).finally(() => {
      if (loadMoreRequest.current === request) loadMoreRequest.current = null
    })
    loadMoreRequest.current = request
    return request
  }, [accessToken, isCurrentSession])

  const authValue = React.useMemo<AuthSessionContextValue>(
    () => ({
      status,
      accessToken,
      refreshToken,
      currentSessionId,
      currentUser,
      isBootstrapping,
      login,
      register,
      logout,
      refreshAppData,
    }),
    [
      accessToken,
      currentSessionId,
      currentUser,
      isBootstrapping,
      login,
      logout,
      refreshAppData,
      refreshToken,
      register,
      status,
    ],
  )

  const workspaceValue = React.useMemo<WorkspaceSessionContextValue>(
    () => ({
      workspaces,
      selectedWorkspaceId: currentWorkspaceId,
      currentWorkspace:
        workspaces.find((workspace) => workspace.id === currentWorkspaceId) ??
        null,
      selectWorkspace,
    }),
    [currentWorkspaceId, selectWorkspace, workspaces],
  )

  const registerDirectory = React.useCallback(async (candidate: Parameters<typeof addConversationDirectory>[1]) => {
    if (!accessToken) throw new Error(i18n.t("error.unauthorized"))
    const generation = sessionGenerationRef.current
    const identity = sessionIdentityRef.current
    const saved = await addConversationDirectory(accessToken, candidate)
    if (!isCurrentSession(generation, identity)) throw new Error(i18n.t("common.sessionExpired.signedOut"))
    if (!saved.id || saved.environment_id !== candidate.environment_id || saved.path !== candidate.path) {
      throw new Error(i18n.t("workbench.invalidResult"))
    }
    // Apply the acknowledged binding before the draft becomes sendable. An older
    // in-flight list must not briefly drop it and route the first send to root.
    conversationRefreshRequestRef.current += 1
    setWorkingDirectories(rows => rows.some(row => row.id === saved.id)
      ? rows.map(row => row.id === saved.id ? saved : row)
      : [...rows, saved])
    return saved
  }, [accessToken, isCurrentSession])

  const updateSidebar = React.useCallback(async (id: string, action: ConversationAction) => {
    if (!accessToken) throw new Error(i18n.t("error.unauthorized"))
    const generation = sessionGenerationRef.current
    const identity = sessionIdentityRef.current
    const selectionAtRequest = conversationSelectionRef.current
    const key = generation + "/" + id
    const previous = pendingSidebarActions.current.get(key)
    const pending = directoryMovesRef.current.get(id)
    const moving = action.action === "move" || action.action === "verify_move"
    const target = action.action === "move" ? action.working_directory_id : pending?.target ?? null
    let confirmed = false
    if (moving) {
      if (action.action === "verify_move" ? pending?.phase !== "unconfirmed" : pending) {
        throw new Error(i18n.t(pending?.phase === "unconfirmed" ? "sidebarDirectory.unconfirmed" : "sidebarDirectory.switching"))
      }
      // Lock immediately, including time spent behind a previous sidebar mutation.
      changeDirectoryMove(id, { target, phase: "moving" })
    }
    const apply = async () => {
      if (!isCurrentSession(generation, identity)) return
      if (action.action === "move" || action.action === "verify_move") {
        let applied = target
        if (action.action === "move") {
          try {
            await saveSidebarAction(accessToken, id, action)
            confirmed = true
          } catch {
            // A failed transport may have lost the response after commit.
          }
        }
        if (!isCurrentSession(generation, identity)) return
        if (!confirmed) {
          const detail = await getConversation(accessToken, id, { cache: "no-store" })
          if (!isCurrentSession(generation, identity)) return
          const actual = detail.working_directory_id
          // A read racing a disconnected PUT can still see the former path.
          // Leave it blocked until a deliberate second check reconciles it.
          if (detail.id !== id || (actual !== null && (typeof actual !== "string" || !actual)) ||
              (action.action === "move" && actual !== target)) {
            throw new Error(i18n.t("sidebarDirectory.unconfirmed"))
          }
          applied = actual
          confirmed = true
        }
        conversationRefreshRequestRef.current += 1
        setConversations(rows => rows.map(row => row.id === id ? { ...row, working_directory_id: applied } : row))
        // The committed move is authoritative even if the background list refresh fails.
        void refreshConversations(undefined, undefined, true).catch(() => {})
        if (applied !== target) throw new Error(i18n.t("sidebarDirectory.notMoved"))
        return
      }
      await saveSidebarAction(accessToken, id, action)
      if (!isCurrentSession(generation, identity)) return
      // Restore preserves the activity time, so an uncached row can still sort outside the first page.
      const detail = action.action === "restore" && !conversationsRef.current.some(item => item.id === id)
        ? await getConversation(accessToken, id)
        : null
      if (!isCurrentSession(generation, identity)) return
      if (action.action === "unread" && selectionAtRequest === conversationSelectionRef.current &&
          selectionAtRequest.conversationId === id) {
        setManualUnread({ key: [id, action.run_id, action.execution_epoch].join("/"), selectionVersion: selectionAtRequest.version })
      }
      conversationRefreshRequestRef.current += 1
      if (detail?.id === id) {
        hasLoadedEarlierConversations.current = true
        setConversations(items => [...items.filter(item => item.id !== id), detail])
      } else {
        setConversations(items => items.map(item => {
          if (item.id !== id) return item
          switch (action.action) {
            case "read": return { ...item, read_run_id: action.run_id, read_execution_epoch: action.execution_epoch }
            case "unread": return { ...item, read_run_id: null, read_execution_epoch: null }
            case "pin": return { ...item, sidebar_pinned: action.pinned }
            case "archive": return { ...item, status: "archived" }
            case "restore": return { ...item, status: "active" }
          }
        }))
      }
      if (action.action !== "read" && action.action !== "unread") await refreshConversations()
    }
    // Preserve mutation order when the visible transcript and a row action both acknowledge a run.
    const request = previous ? previous.then(apply, apply) : apply()
    pendingSidebarActions.current.set(key, request)
    try { await request } finally {
      if (moving && isCurrentSession(generation, identity)) {
        changeDirectoryMove(id, confirmed ? null : { target, phase: "unconfirmed" })
      }
      if (pendingSidebarActions.current.get(key) === request) pendingSidebarActions.current.delete(key)
    }
  }, [accessToken, changeDirectoryMove, isCurrentSession, refreshConversations])

  const archiveDirectory = React.useCallback(async (directory: string | null) => {
    if (!accessToken) throw new Error(i18n.t("error.unauthorized"))
    const generation = sessionGenerationRef.current
    const identity = sessionIdentityRef.current
    const result = await archiveDirectoryConversations(accessToken, currentSessionId, directory)
    if (isCurrentSession(generation, identity)) {
      hasLoadedEarlierConversations.current = false
      loadMoreRequest.current = null
      await refreshConversations()
    }
    return result.archived
  }, [accessToken, currentSessionId, isCurrentSession, refreshConversations])

  const renameConversation = React.useCallback(async (conversationId: string, title: string) => {
    if (!accessToken) throw new Error(i18n.t("chat.header.renameFailed"))
    const generation = sessionGenerationRef.current
    const saved = await persistConversationTitle(accessToken, conversationId, title)
    if (generation !== sessionGenerationRef.current) return
    // Invalidate list reads started before the canonical rename response.
    conversationRefreshRequestRef.current += 1
    setConversations((current) => current.map((conversation) =>
      conversation.id === conversationId ? { ...conversation, title: saved.title } : conversation
    ))
    setSelectedSubagent(current => current?.id === conversationId ? { ...current, title: saved.title } : current)
  }, [accessToken])

  const forkConversation = React.useCallback(async (conversationId: string, messageSeq?: number) => {
    if (!accessToken) throw new Error(i18n.t("common.sessionExpired.signedOut"))
    const generation = sessionGenerationRef.current
    const session = sessionIdentityRef.current
    const fork = await forkConversationHistory(accessToken, conversationId, messageSeq)
    if (!isCurrentSession(generation, session)) throw new Error(i18n.t("common.sessionExpired.signedOut"))
    conversationRefreshRequestRef.current += 1
    setConversations(current => [fork, ...current.filter(item => item.id !== fork.id)])
    notify.success({ title: i18n.t("presentation.forkSucceeded"), description: fork.title })
    return fork
  }, [accessToken, isCurrentSession])

  const getConversationSelectionIdentity = React.useCallback(() => ({
    sessionId: sessionIdentityRef.current,
    version: conversationSelectionRef.current.version,
  }), [])

  const conversationValue = React.useMemo<ConversationSessionContextValue>(
    () => ({
      conversations,
      currentSubagent: selectedSubagent?.id === currentConversationId ? selectedSubagent : null,
      workingDirectories,
      registerDirectory,
      manuallyUnreadRun: manualUnread?.selectionVersion === selectionVersion ? manualUnread.key : null,
      hasMoreActiveConversations,
      loadMoreActiveConversations,
      currentConversationId,
      selectionVersion,
      refreshConversations: refreshConversationList,
      renameConversation,
      updateSidebar,
      directoryMoves,
      directoryBlocked,
      archiveDirectory,
      createConversation: createConversationForWorkspace,
      forkConversation,
      selectConversation,
      getConversationSelectionIdentity,
      restoreConversation,
    }),
    [
      conversations,
      selectedSubagent,
      workingDirectories,
      registerDirectory,
      manualUnread,
      hasMoreActiveConversations,
      loadMoreActiveConversations,
      createConversationForWorkspace,
      forkConversation,
      currentConversationId,
      selectionVersion,
      refreshConversationList,
      renameConversation,
      updateSidebar,
      directoryMoves,
      directoryBlocked,
      archiveDirectory,
      selectConversation,
      getConversationSelectionIdentity,
      restoreConversation,
    ],
  )

  return (
    <AuthSessionContext.Provider value={authValue}>
      <WorkspaceSessionContext.Provider value={workspaceValue}>
        <ConversationSessionContext.Provider value={conversationValue}>
          {children}
        </ConversationSessionContext.Provider>
      </WorkspaceSessionContext.Provider>
    </AuthSessionContext.Provider>
  )
}

export function useAuthSession() {
  const context = React.useContext(AuthSessionContext)

  if (!context) {
    throw new Error("useAuthSession must be used within AppSessionProvider")
  }

  return context
}

export function useWorkspaceSession() {
  const context = React.useContext(WorkspaceSessionContext)

  if (!context) {
    throw new Error(
      "useWorkspaceSession must be used within AppSessionProvider",
    )
  }

  return context
}

export function useConversationSession() {
  const context = React.useContext(ConversationSessionContext)

  if (!context) {
    throw new Error(
      "useConversationSession must be used within AppSessionProvider",
    )
  }

  return context
}

export function useAppSession(): AppSessionContextValue {
  return {
    ...useAuthSession(),
    ...useWorkspaceSession(),
    ...useConversationSession(),
  }
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuthSession()
  const location = useLocation()
  const returnTo = `${location.pathname}${location.search}${location.hash}`

  React.useEffect(() => {
    rememberReturnPath(returnTo)
  }, [returnTo])

  if (status === "loading") {
    return <FullPageLoading />
  }

  if (status !== "authenticated") {
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo } satisfies ReturnRouteState}
      />
    )
  }

  return <>{children}</>
}

export function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { status, currentUser } = useAuthSession()
  const location = useLocation()
  const returnTo = `${location.pathname}${location.search}${location.hash}`

  if (status === "loading") {
    return <FullPageLoading />
  }

  if (status !== "authenticated") {
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo } satisfies ReturnRouteState}
      />
    )
  }

  if (currentUser?.role !== "admin") {
    return <Navigate to={defaultPath} replace />
  }

  return <>{children}</>
}

export function RedirectIfAuthenticated({
  children,
}: {
  children: React.ReactNode
}) {
  const { status, isBootstrapping } = useAuthSession()
  const location = useLocation()

  if (status === "loading" || isBootstrapping) {
    return <FullPageLoading />
  }

  if (status === "authenticated") {
    const state = location.state as ReturnRouteState | null
    return (
      <Navigate to={getReturnPath(state?.returnTo, defaultPath)} replace />
    )
  }

  return <>{children}</>
}

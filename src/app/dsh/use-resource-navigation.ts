import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { useLocation } from "react-router-dom"
import { draftPath } from "@/routes/conversation-path"
import { findTabPane, type TabId } from "@deepseek-ai/dsh-client-ui-dockkit"
import { createIdempotencyKey } from "@/lib/api/base-client"
import { confirm } from "@/lib/app/confirm"
import { useDocumentBook } from "@/features/workspace/model/document-editors"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import type { WorkspaceTabs } from "./client-profile.js"
import { fileAddress, type FileTarget } from "./resource-address"
import type { ResourceActions } from "./resource-actions"

export type ResourceAnchor = { scope: string; tabId: string; address: string; hash: string }

const storageKey = (session: string) => `ineffable.dock-draft.v1.${encodeURIComponent(session)}`
function storedDraft(session: string | null) {
  try { return session ? sessionStorage.getItem(storageKey(session)) : null } catch { return null }
}

export function useResourceNavigation(tabs: WorkspaceTabs) {
  const book = useDocumentBook()
  const { t } = useTranslation()
  useLayoutEffect(() => book.onRestriction(tabs.restrict), [book, tabs])
  const { currentUser, currentSessionId } = useAuthSession()
  const { currentConversationId, getConversationSelectionIdentity } = useConversationSession()
  const prefix = "ineffable." + encodeURIComponent(currentUser!.id) + "."
  const location = useLocation()
  const presetDraft = location.pathname !== draftPath || !currentSessionId ? null
    : location.state?.pluginDraftSession === currentSessionId ? "plugin-" + location.key
    : location.state?.automationDraftSession === currentSessionId ? "automation-" + location.key
    : location.state?.directoryDraftSession === currentSessionId && typeof location.state?.directoryDraft === "string" &&
      location.state.directoryDraft.startsWith("directory-") ? location.state.directoryDraft as string : null
  const [selectedDraft, setDraft] = useState<{session: string | null; id: string}>()
  const regularDraft = useMemo(() => selectedDraft && selectedDraft.session === currentSessionId ? selectedDraft.id
    : storedDraft(currentSessionId) ?? createIdempotencyKey("draft"), [selectedDraft, currentSessionId])
  useLayoutEffect(() => {
    if (!currentSessionId) return
    try { sessionStorage.setItem(storageKey(currentSessionId), regularDraft) } catch { /* Storage is optional. */ }
  }, [currentSessionId, regularDraft])
  const draft = presetDraft ?? regularDraft
  const scope = prefix + (currentConversationId ? "conversation." + currentConversationId : "draft." + draft)
  // The layout belongs to the selected scope, including before tabs.select commits it.
  const readLayout = useCallback(() => tabs.getSnapshot(scope), [tabs, scope])
  const layout = useSyncExternalStore(tabs.subscribe, readLayout)
  const activeScope = useRef("")
  useLayoutEffect(() => {
    activeScope.current = scope
    tabs.select(scope)
    return () => { activeScope.current = "" }
  }, [scope, tabs])
  const [anchor, setAnchor] = useState<ResourceAnchor | null>(null)
  const consumeAnchor = useCallback((request: ResourceAnchor) => {
    setAnchor(current => current === request ? null : current)
  }, [])
  const readers = useRef(new Set<{ scope: string; revoke: () => void }>())
  const registerReader = useCallback((scope: string, revoke: () => void) => {
    const reader = { scope, revoke }
    readers.current.add(reader)
    return () => { readers.current.delete(reader) }
  }, [])
  useEffect(() => {
    function promote(e: Event) {
      const data = (e as CustomEvent<{ sessionId: string; draft: string; conversationId: string }>).detail
      if (data.sessionId === currentSessionId && data.draft === draft) {
        const from = prefix + "draft." + draft, to = prefix + "conversation." + data.conversationId
        book.promote(from, to)
        tabs.promote(from, to)
      }
    }
    function capture(e: Event) {
      if (!currentConversationId) (e as CustomEvent<{ draft?: string }>).detail.draft = draft
    }
    function endLogin(e: Event) {
      if (!currentSessionId || (e as CustomEvent).detail !== currentSessionId) return
      for (const reader of readers.current) if (reader.scope.startsWith(prefix)) reader.revoke()
      setAnchor(null)
      book.dispose()
      tabs.discard(scope)
      try {
        sessionStorage.removeItem(storageKey(currentSessionId))
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith("dsh.sidebar-right.v1." + prefix) || key.startsWith("ineffable.read." + prefix)) localStorage.removeItem(key)
        }
      } catch { /* Storage is optional. */ }
    }
    function denied(e: Event) {
      const { session, conversation } = (e as CustomEvent<{ session: string; conversation: string }>).detail
      if (session !== currentSessionId) return
      const key = prefix + "conversation." + conversation
      for (const reader of readers.current) if (reader.scope === key) reader.revoke()
      setAnchor(current => current?.scope === key ? null : current)
      book.dropScope(key)
      tabs.discard(key)
      try {
        for (const name of Object.keys(localStorage)) if (name.startsWith("ineffable.read." + key + ".")) localStorage.removeItem(name)
      } catch { /* Storage is optional. */ }
    }
    window.addEventListener("ineffable:conversation-denied",denied)
    window.addEventListener("ineffable:session-ended", endLogin)
    window.addEventListener("ineffable:draft:accepted", promote)
    window.addEventListener("ineffable:draft:capture", capture)
    return () => { window.removeEventListener("ineffable:conversation-denied",denied); window.removeEventListener("ineffable:session-ended", endLogin); window.removeEventListener("ineffable:draft:accepted", promote); window.removeEventListener("ineffable:draft:capture", capture) }
  }, [tabs, draft, currentConversationId, currentSessionId, prefix, scope, book])
  const newDraft = () => {
    // Leave a preset by returning to the regular draft. It may own an unsent
    // message, uploads, or an admission still waiting for its server receipt.
    if (presetDraft) return true
    const abandoned = prefix + "draft." + draft
    const reset = () => {
      book.dropScope(abandoned)
      tabs.discard(abandoned)
      setDraft({ session: currentSessionId, id: createIdempotencyKey("draft") })
      window.dispatchEvent(new CustomEvent("ineffable:draft:reset", { detail: currentSessionId }))
      return true
    }
    if (!book.hasUnsaved(abandoned)) return reset()
    const before = getConversationSelectionIdentity()
    return confirm({ title: t("interaction.unsavedTitle"), description: t("interaction.unsavedHint") }).then(approved => {
      const now = getConversationSelectionIdentity()
      if (!approved || before.sessionId !== now.sessionId || before.version !== now.version || activeScope.current !== scope) return false
      return reset()
    })
  }
  const reveal = useCallback(() => tabs.action("setExpanded", true), [tabs])
  const hide = useCallback(() => tabs.action("setExpanded", false), [tabs])
  const openFilesShortcut = useCallback((element: Element | null) => {
    if (activeScope.current !== scope) return
    tabs.openFilesShortcut(element)
    setAnchor(null)
  }, [scope, tabs])
  const openResource = useCallback<ResourceActions["openResource"]>((target, options) => {
    if (activeScope.current !== scope) return false
    if (target.kind === "conversation" && target.conversation === currentConversationId) return false
    if ((target.kind === "compaction" || target.kind === "plan" || target.kind === "machine-changes") && target.conversation !== currentConversationId) return false
    const layout = tabs.getSnapshot()
    if (!layout) return false
    const origin = options?.origin
    const source = origin && layout.tabs[origin.tabId as TabId]
    if (origin && source?.contentId !== origin.address) return false
    const originPane = source && findTabPane(layout, source.id)
    const active = source ?? tabs.active()
    const directory = target.kind === "workspace" || target.kind === "locations" || (target.kind === "machine" && target.directory)
    const replaceTab = options?.replaceTab ?? (directory && (active?.kind === "files" || active?.kind === "guide") ? active.id : undefined)
    const replaced = replaceTab ? layout.tabs[replaceTab as TabId] : undefined
    const address = fileAddress(target)
    tabs.open(address, {
      replaceTab,
      paneId: originPane?.host === "dock" ? originPane.id : undefined,
      focus: options?.focus,
    })
    const opened = tabs.active()
    // Revealing an existing tab leaves its replacement intact in the dock store.
    if (replaced?.kind === "guide" && opened?.contentId === address) {
      tabs.close(replaced.id, scope, replaced.contentId)
    }
    setAnchor(options?.anchor && opened?.contentId === address
      ? { scope, tabId: opened.id, address, hash: options.anchor }
      : null)
    return opened?.contentId === address
  }, [currentConversationId, scope, tabs])
  const compare = useCallback((before: FileTarget, after: FileTarget) => {
    if (activeScope.current !== scope) return
    tabs.open(fileAddress(before))
    tabs.open(fileAddress(after), { preferNewPane: true, revealIfOpened: false })
  }, [scope, tabs])
  return { tabs, scope, layout, presetDraft, anchor, consumeAnchor, registerReader, openResource, openFilesShortcut, compare, newDraft, reveal, hide }
}
export type ResourceNavigation = ReturnType<typeof useResourceNavigation>

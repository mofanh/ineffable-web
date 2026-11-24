import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { confirm } from "@/lib/app/confirm"
import { useDocumentBook } from "@/features/workspace/model/document-editors"
import { useLocation, useNavigate, useNavigationType } from "react-router-dom"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import type { WorkspaceTabs } from "./client-profile.js"
import { fileAddress, filePath, fileTarget, targetOf, type FileTarget } from "./resource-address"

export function useResourceNavigation(tabs: WorkspaceTabs) {
  const book = useDocumentBook()
  const { t } = useTranslation()
  useLayoutEffect(() => book.onRestriction(tabs.restrict), [book, tabs])
  const location = useLocation()
  const navigate = useNavigate()
  const action = useNavigationType()
  const { currentUser, currentSessionId } = useAuthSession()
  const { currentConversationId, selectConversation, getConversationSelectionIdentity } = useConversationSession()
  const prefix = "ineffable." + encodeURIComponent(currentUser!.id) + "."
  const [draft, setDraft] = useState(() => crypto.randomUUID())
  const scope = prefix + (currentConversationId ? "conversation." + currentConversationId : "draft." + draft)
  const layout = useSyncExternalStore(tabs.subscribe, tabs.getSnapshot)
  const last = useRef<{ key: string; scope: string } | null>(null)
  const committed = useRef<{ from: string; url: string } | null>(null)
  const syncUrl = useCallback((replace: boolean) => {
    const active = tabs.active()
    const target=active && targetOf(active.contentId)
    const local=target && ["machine","terminal","child"].includes(target.kind)
    const url=target && !local ? filePath(target) : "/chat"
    if(local)replace=true
    if (url === location.pathname + location.search) return
    committed.current = { from: location.key, url }
    void navigate(url, { replace })
  }, [location.key, location.pathname, location.search, navigate, tabs])
  useLayoutEffect(() => {
    const previous = last.current
    if (previous?.scope === scope && previous.key === location.key) return
    const changedScope = previous && previous.scope !== scope
    const target = fileTarget(location.pathname, location.search)
    const privateEntry = target || location.pathname === "/chat"
    const stored = window.history.state
    const owner = stored?.usr?.ineffableResourceOwner
    if (privateEntry && previous?.key !== location.key && action === "POP" && owner?.session === currentSessionId) {
      if (owner.conversation !== currentConversationId) {
        selectConversation(owner.conversation ?? null)
        return
      }
      if (!owner.conversation && owner.draft && owner.draft !== draft) {
        setDraft(owner.draft)
        return
      }
    }
    last.current = { key: location.key, scope }
    tabs.select(scope, !currentConversationId)
    if (privateEntry && currentSessionId) {
      const provenance = { session: currentSessionId, conversation: currentConversationId, draft: currentConversationId ? undefined : draft }
      window.history.replaceState({...stored, usr: {...stored?.usr, ineffableResourceOwner: provenance}}, "")
    }
    if (changedScope && previous.key === location.key) {
      if (target || location.pathname === "/chat") syncUrl(true)
      return
    }
    const owned = committed.current
    committed.current = null
    if (owned?.from === previous?.key && owned?.url === location.pathname + location.search) return
    if (target) {
      const address = fileAddress(target)
      const active = tabs.active()
      // All directories are browsed in the Files tab. Documents keep independent identities.
      const navigator = active && ["files", "guide"].includes(active.kind) && ["workspace", "locations", "machine"].includes(target.kind)
        && (target.kind !== "machine" || target.directory)
      tabs.open(address, navigator ? { replaceTab: active.id } : undefined)
    } else if (location.pathname === "/chat") {
      if (previous && !changedScope) tabs.action("setExpanded", false)
      else if (tabs.getSnapshot()?.expanded) syncUrl(true)
    }
  }, [tabs, scope, currentConversationId, currentSessionId, draft, action, selectConversation, location, syncUrl])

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
      if ((e as CustomEvent).detail !== currentSessionId) return
      book.dispose()
      tabs.discard(scope)
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith("dsh.sidebar-right.v1." + prefix) || key.startsWith("ineffable.read." + prefix)) localStorage.removeItem(key)
        }
      } catch { /* Storage is optional. */ }
    }
    const denied=(e:Event)=>{
      const {session,conversation}=(e as CustomEvent<{session:string;conversation:string}>).detail
      if(session!==currentSessionId)return
      const key=prefix+"conversation."+conversation
      book.dropScope(key);tabs.discard(key)
      try {for(const k of Object.keys(localStorage))if(k.startsWith("ineffable.read."+key+"."))localStorage.removeItem(k)}catch{/* storage optional */}
    }
    window.addEventListener("ineffable:conversation-denied",denied)
    window.addEventListener("ineffable:session-ended", endLogin)
    window.addEventListener("ineffable:draft:accepted", promote)
    window.addEventListener("ineffable:draft:capture", capture)
    return () => { window.removeEventListener("ineffable:conversation-denied",denied); window.removeEventListener("ineffable:session-ended", endLogin); window.removeEventListener("ineffable:draft:accepted", promote); window.removeEventListener("ineffable:draft:capture", capture) }
  }, [tabs, draft, currentConversationId, currentSessionId, prefix, scope, book])
  const newDraft = () => {
    const abandoned = prefix + "draft." + draft
    const reset = () => {
      book.dropScope(abandoned)
      tabs.discard(abandoned)
      setDraft(crypto.randomUUID())
      return true
    }
    if (!book.hasUnsaved(abandoned)) return reset()
    const before = getConversationSelectionIdentity()
    return confirm({ title: t("interaction.unsavedTitle"), description: t("interaction.unsavedHint") }).then(approved => {
      const now = getConversationSelectionIdentity()
      if (!approved || before.sessionId !== now.sessionId || before.version !== now.version || last.current?.scope !== scope) return false
      return reset()
    })
  }
  const reveal = () => {
    if (!tabs.active()) void navigate("/files")
    else { tabs.action("setExpanded", true); syncUrl(false) }
  }
  const hide = () => { tabs.action("setExpanded", false) }
  const openLocal=(target:FileTarget)=>{
    const active=tabs.active()
    const replaceTab=target.kind==="machine" && target.directory && active?.kind==="files"? active.id:undefined
    tabs.open(fileAddress(target),replaceTab?{replaceTab}:undefined)
    syncUrl(true)
  }
  const compare=(before:FileTarget,after:FileTarget)=>{
    tabs.open(fileAddress(before))
    tabs.open(fileAddress(after),{preferNewPane:true,revealIfOpened:false})
    syncUrl(false)
  }
  return { tabs, scope, layout, syncUrl, openLocal, compare, newDraft, reveal, hide }
}
export type ResourceNavigation = ReturnType<typeof useResourceNavigation>

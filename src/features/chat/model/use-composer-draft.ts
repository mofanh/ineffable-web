import { useEffect, useMemo, useSyncExternalStore } from "react"

class ComposerDraft {
  private text = ""
  private listeners = new Set<() => void>()
  private drafts: Map<string, ComposerDraft>
  private key: string
  revision = 0

  constructor(drafts: Map<string, ComposerDraft>, key: string) {
    this.drafts = drafts
    this.key = key
  }
  getText = () => this.text
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  setText = (text: string) => {
    if (text === this.text) return
    this.text = text
    this.revision++
    if (text) this.drafts.set(this.key, this)
    else if (this.drafts.get(this.key) === this) this.drafts.delete(this.key)
    for (const changed of this.listeners) changed()
  }
  moveTo = (id: string) => {
    if (this.drafts.get(this.key) === this) this.drafts.delete(this.key)
    this.key = id
    if (this.text) this.drafts.set(id, this)
  }
  clearSubmitted = (revision: number) => {
    if (this.revision === revision) this.setText("")
  }
}

// Only unsent drafts are retained. The original buffer follows its first admitted conversation.
export function useComposerDraft(sessionId: string | null, key: string) {
  const store = useMemo(() => ({ sessionId, drafts: new Map<string, ComposerDraft>() }), [sessionId])
  const draft = useMemo(() => store.drafts.get(key) ?? new ComposerDraft(store.drafts, key), [key, store])
  const text = useSyncExternalStore(draft.subscribe, draft.getText)
  useEffect(() => {
    function denied(event: Event) {
      const { session, conversation } = (event as CustomEvent<{session: string; conversation: string}>).detail
      if (session === store.sessionId) store.drafts.get(conversation)?.setText("")
    }
    window.addEventListener("ineffable:conversation-denied", denied)
    return () => window.removeEventListener("ineffable:conversation-denied", denied)
  }, [store])
  return { text, identity: draft, setText: draft.setText, moveTo: draft.moveTo, clearSubmitted: draft.clearSubmitted, revision: draft.revision }
}

import { useCallback, useLayoutEffect, useMemo, useReducer, useSyncExternalStore } from "react"

const prefix = (session: string) => `ineffable.composer-draft.v1.${encodeURIComponent(session)}.`
const textKey = (session: string, key: string) => prefix(session) + "text." + key
const generationKey = (session: string) => prefix(session) + "generation"

function read(key: string) {
  try { return sessionStorage.getItem(key) } catch { return null }
}

function write(key: string, text: string) {
  try {
    if (text) sessionStorage.setItem(key, text)
    else sessionStorage.removeItem(key)
  } catch { /* The draft stays available in memory. */ }
}

export function useNewDraftGeneration(session: string | null) {
  const generation = useMemo(() => {
    const stored = session ? Number(read(generationKey(session))) : 0
    let value = Number.isSafeInteger(stored) && stored >= 0 ? stored : 0
    return {
      get value() { return value },
      advance() {
        if (session) {
          write(textKey(session, `new:${value}`), "")
          write(generationKey(session), String(value + 1))
        }
        value++
      },
    }
  }, [session])
  const [, redraw] = useReducer((revision: number) => revision + 1, 0)
  const advance = useCallback(() => {
    generation.advance()
    redraw()
  }, [generation])
  return [generation.value, advance] as const
}

class DraftStore {
  closed = false
  readonly drafts = new Map<string, ComposerDraft>()

  readonly session: string | null

  constructor(session: string | null) { this.session = session }
  open() { this.closed = false }
  close() { this.closed = true }
}

class ComposerDraft {
  private text: string
  private listeners = new Set<() => void>()
  revision = 0

  private readonly store: DraftStore
  private key: string

  constructor(store: DraftStore, key: string, initialText: string) {
    this.store = store
    this.key = key
    this.text = store.session ? read(textKey(store.session, key)) ?? initialText : initialText
  }
  getText = () => this.text
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  setText = (text: string) => {
    if (this.store.closed || this.store.drafts.get(this.key) !== this || text === this.text) return
    this.text = text
    this.revision++
    const { session } = this.store
    const currentGeneration = session ? Number(read(generationKey(session))) : 0
    if (session && (!this.key.startsWith("new:") || this.key === `new:${currentGeneration}`)) {
      if (this.key.startsWith("automation:")) this.persistAutomationDraft(session, text)
      else write(textKey(session, this.key), text)
    }
    for (const changed of this.listeners) changed()
  }
  private persistAutomationDraft(session: string, text: string) {
    try { sessionStorage.setItem(textKey(session, this.key), text) } catch { /* Storage is optional. */ }
  }
  moveTo = (id: string) => {
    const { drafts, session, closed } = this.store
    if (closed || drafts.get(this.key) !== this || id === this.key ||
        (drafts.get(id)?.getText() ?? (session && read(textKey(session, id))))) return
    drafts.delete(this.key)
    if (session) {
      if (this.key.startsWith("automation:")) this.persistAutomationDraft(session, "")
      else write(textKey(session, this.key), "")
      write(textKey(session, id), this.text)
    }
    this.key = id
    drafts.set(id, this)
  }
  clearSubmitted = (revision: number) => {
    if (this.revision === revision) this.setText("")
  }
}

// Keep unsent text scoped to its conversation. The original buffer follows its first admitted conversation.
export function useComposerDraft(sessionId: string | null, key: string, initialText = "") {
  const store = useMemo(() => new DraftStore(sessionId), [sessionId])
  // An upload can still complete for this draft while another conversation is visible.
  const draft = useMemo(() => {
    const existing = store.drafts.get(key)
    if (existing) return existing
    const created = new ComposerDraft(store, key, initialText)
    store.drafts.set(key, created)
    return created
  }, [key, store, initialText])
  const text = useSyncExternalStore(draft.subscribe, draft.getText)
  useLayoutEffect(() => {
    store.open()
    function denied(event: Event) {
      const { session, conversation } = (event as CustomEvent<{session: string; conversation: string}>).detail
      if (session !== store.session) return
      store.drafts.get(conversation)?.setText("")
      write(textKey(session, conversation), "")
    }
    function ended(event: Event) {
      const session = (event as CustomEvent<string>).detail
      if (session !== store.session) return
      store.close()
      try {
        for (const key of Object.keys(sessionStorage)) {
          if (key.startsWith(prefix(session))) sessionStorage.removeItem(key)
        }
      } catch { /* Storage is optional. */ }
    }
    window.addEventListener("ineffable:conversation-denied", denied)
    window.addEventListener("ineffable:session-ended", ended)
    return () => {
      store.close()
      window.removeEventListener("ineffable:conversation-denied", denied)
      window.removeEventListener("ineffable:session-ended", ended)
    }
  }, [store])
  return { text, identity: draft, setText: draft.setText, moveTo: draft.moveTo, clearSubmitted: draft.clearSubmitted, revision: draft.revision }
}

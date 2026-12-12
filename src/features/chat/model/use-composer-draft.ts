import { useCallback, useLayoutEffect, useMemo, useReducer, useSyncExternalStore } from "react"

import type { streamConversationSend } from "@/features/chat/api/chat-api"

const prefix = (session: string) => `ineffable.composer-draft.v1.${encodeURIComponent(session)}.`
const textKey = (session: string, key: string) => prefix(session) + "text." + key
const generationKey = (session: string) => prefix(session) + "generation"
const draftKey = (session: string, key: string) => prefix(session) + "state." + key

export type SubmittedDraftInput = Parameters<typeof streamConversationSend>[1] & { input_request_id: string }
export type PendingDraftAdmission = {
  payload: SubmittedDraftInput
  revision: number
  imageItemIds: string[]
}
type StoredDraft = { text: string; revision: number; pending?: PendingDraftAdmission }

function readDraft(session: string, key: string): StoredDraft | undefined {
  const raw = read(draftKey(session, key))
  if (raw) {
    try {
      const state = JSON.parse(raw) as StoredDraft
      if (typeof state.text === "string" && Number.isSafeInteger(state.revision)) {
        const pending = state.pending
        if (!pending?.payload?.conversation_id || !pending.payload.input_request_id ||
            typeof pending.payload.content !== "string" || !Number.isSafeInteger(pending.revision)) {
          return { text: state.text, revision: state.revision }
        }
        return {
          ...state,
          pending: {
            ...pending,
            imageItemIds: Array.isArray(pending.imageItemIds)
              ? pending.imageItemIds.filter(id => typeof id === "string")
              : [],
          },
        }
      }
    } catch { /* Ignore malformed browser storage. */ }
  }
  const legacy = read(textKey(session, key))
  return legacy === null ? undefined : { text: legacy, revision: 0 }
}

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
          write(draftKey(session, `new:${value}`), "")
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
  get(key: string, initialText: string) {
    const existing = this.drafts.get(key)
    if (existing) return existing
    const draft = new ComposerDraft(this, key, initialText)
    this.drafts.set(key, draft)
    return draft
  }

  open() { this.closed = false }
  close() { this.closed = true }
}

class ComposerDraft {
  private text: string
  private listeners = new Set<() => void>()
  revision = 0
  private pending?: PendingDraftAdmission
  readonly restoredAdmission?: PendingDraftAdmission

  private readonly store: DraftStore
  private key: string

  constructor(store: DraftStore, key: string, initialText: string) {
    this.store = store
    this.key = key
    const state = store.session ? readDraft(store.session, key) : undefined
    this.text = state?.text ?? initialText
    this.revision = state?.revision ?? 0
    this.pending = this.restoredAdmission = state?.pending
  }
  // This lock follows the draft across navigation, including the interval
  // before creation returns a conversation ID for the durable input request.
  private submission?: object
  isSubmitting = () => Boolean(this.submission)
  acquireSubmission = () => {
    if (this.submission) return null
    const owner = {}
    this.submission = owner
    for (const changed of this.listeners) changed()
    return () => {
      if (this.submission !== owner) return
      this.submission = undefined
      for (const changed of this.listeners) changed()
    }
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
    this.persist()
    for (const changed of this.listeners) changed()
  }
  private persist() {
    const { session, closed } = this.store
    if (!session || closed || this.store.drafts.get(this.key) !== this) return
    if (this.key.startsWith("new:") && this.key !== `new:${Number(read(generationKey(session)))}`) return
    write(draftKey(session, this.key), this.text || this.pending || (this.key.startsWith("automation:") || this.key.startsWith("plugin:"))
      ? JSON.stringify({ text: this.text, revision: this.revision, pending: this.pending })
      : "")
    write(textKey(session, this.key), "")
  }
  getPendingAdmission = () => this.pending
  beginAdmission = (receipt: PendingDraftAdmission) => {
    this.pending = receipt
    this.persist()
    for (const changed of this.listeners) changed()
  }
  clearAdmission = (request: string, admitted = false) => {
    const receipt = this.pending
    if (receipt?.payload.input_request_id !== request) return
    this.pending = undefined
    if (admitted && receipt.revision === this.revision && this.text) {
      this.setText("")
    } else {
      this.persist()
      for (const changed of this.listeners) changed()
    }
  }
  discard = () => {
    if (this.pending) this.clearAdmission(this.pending.payload.input_request_id)
    this.setText("")
    if (this.store.session) {
      write(draftKey(this.store.session, this.key), "")
      write(textKey(this.store.session, this.key), "")
    }
  }
  moveTo = (id: string) => {
    const { drafts, session, closed } = this.store
    if (closed || drafts.get(this.key) !== this || id === this.key ||
        (drafts.get(id)?.getText() ?? (session && readDraft(session, id)?.text))) return
    const previousKey = this.key
    drafts.delete(previousKey)
    this.key = id
    drafts.set(id, this)
    this.persist()
    if (session) {
      write(draftKey(session, previousKey), (previousKey.startsWith("automation:") || previousKey.startsWith("plugin:"))
        ? JSON.stringify({ text: "", revision: this.revision })
        : "")
      write(textKey(session, previousKey), "")
    }
  }
  clearSubmitted = (revision: number) => {
    if (this.revision === revision) this.setText("")
  }
}

// Keep unsent text scoped to its conversation. The original buffer follows its first admitted conversation.
export function useComposerDraft(sessionId: string | null, key: string, initialText = "") {
  const store = useMemo(() => new DraftStore(sessionId), [sessionId])
  // An upload can still complete for this draft while another conversation is visible.
  // A background admission can move a draft while its old key is on screen again.
  const draft = store.get(key, initialText)
  const submitting = useSyncExternalStore(draft.subscribe, draft.isSubmitting)
  const text = useSyncExternalStore(draft.subscribe, draft.getText)
  const pending = useSyncExternalStore(draft.subscribe, draft.getPendingAdmission)
  useLayoutEffect(() => {
    store.open()
    function denied(event: Event) {
      const { session, conversation } = (event as CustomEvent<{session: string; conversation: string}>).detail
      if (session !== store.session) return
      for (const draft of store.drafts.values()) {
        const pending = draft.getPendingAdmission()
        if (pending?.payload.conversation_id === conversation) draft.clearAdmission(pending.payload.input_request_id)
      }
      store.drafts.get(conversation)?.discard()
      write(textKey(session, conversation), "")
      write(draftKey(session, conversation), "")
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
  return { text, pending, submitting, identity: draft, setText: draft.setText, moveTo: draft.moveTo, clearSubmitted: draft.clearSubmitted, revision: draft.revision }
}

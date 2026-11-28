import type { AutomationDraft } from "@/features/automations/automation-draft"
import { createContext, useCallback, useContext, useSyncExternalStore, type SetStateAction } from "react"
import { updateWorkspaceObjectContent, type WorkspaceObject, type WorkspaceObjectVersion } from "../api/workspace-api"
import { dispatchWorkspaceObjectsChanged } from "@/lib/workspace-events"
import { normalizeAppError } from "@/lib/app/api-errors"

type EditorState = {
  object: WorkspaceObject | null
  version: WorkspaceObjectVersion | null
  content: string
  baseline: string | null
  unpreviewableTextVersion: string | null
  editing: boolean
  saving: boolean
  createUncertain: boolean
  result: "idle" | "saved" | "conflict" | "uncertain"
  error: string | null
}
const fresh = (): EditorState => ({ object: null, version: null, content: "", baseline: "", unpreviewableTextVersion: null, editing: false, saving: false, createUncertain: false, result: "idle", error: null })

export class DocumentEditor {
  private state = fresh()
  private listeners = new Set<() => void>()
  private write?: Promise<boolean>
  private authority = 0
  private retainedVersion?: string
  private alive = true
  private readonly onDenied?: () => void
  constructor(onDenied?: () => void) { this.onDenied = onDenied }
  ownsAccess = () => { const generation = this.authority; return () => this.alive && this.authority === generation }
  cursor = { anchor: 0, head: 0 }
  setCursor = (anchor: number, head: number) => { this.cursor = { anchor, head } }
  revision = 0
  get snapshot() { return this.state }
  get draftVersion() { return this.retainedVersion ?? this.state.version?.id }
  get dirty() { return this.state.baseline === null || this.state.content !== this.state.baseline }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  set<K extends keyof EditorState>(key: K, value: SetStateAction<EditorState[K]>) {
    const current = this.state[key]
    const next = typeof value === "function" ? value(current) : value
    if (!this.alive) return
    if ((key === "baseline" && next === this.state.content) || (key === "content" && next === this.state.baseline)) {
      this.retainedVersion = undefined
    }
    if (next === current) return
    if (key === "content") this.revision++
    this.state = { ...this.state, [key]: next }
    for (const listener of this.listeners) listener()
  }
  restrict() {
    this.authority++
    const draft = this.dirty ? this.state.content : undefined
    this.retainedVersion = draft === undefined ? undefined : this.retainedVersion ?? this.state.version?.id
    this.state = { ...fresh(), content: draft ?? "", baseline: draft !== undefined ? null : "",
      editing: draft !== undefined && this.state.editing }
    for (const listener of this.listeners) listener()
  }
  dispose() { this.alive = false; this.authority++; this.state = fresh(); this.listeners.clear() }

  save(token: string): Promise<boolean> {
    if (this.write) return this.write
    const { object, version, content } = this.state
    if (!this.alive || this.state.saving || !object || !version || !this.dirty || this.state.result === "uncertain") return Promise.resolve(false)
    const owner = this.authority
    this.set("saving", true)
    this.set("error", null)
    const work = updateWorkspaceObjectContent(token, object.workspace_id, object.id, {
      content, mime_type: object.mime_type, expected_version_id: this.draftVersion ?? version.id,
    }).then(receipt => {
      if (this.alive && owner === this.authority) {
        this.retainedVersion = undefined
        this.set("object", receipt.object); this.set("version", receipt.version)
        this.set("baseline", content); this.set("result", "saved")
      }
      dispatchWorkspaceObjectsChanged({ workspaceId: object.workspace_id, objectId: object.id, path: receipt.object.path, versionId: receipt.version.id, action: "write_file", source: "user" })
      return true
    }, cause => {
      if (this.alive && owner === this.authority) {
        const error = normalizeAppError(cause)
        if (error.status === 401 || error.status === 403 || error.status === 404) { if (this.onDenied) this.onDenied(); else this.restrict() }
        this.set("result", error.status === 409 ? "conflict" : !error.status || error.status >= 500 ? "uncertain" : "idle")
        this.set("error", error.message)
      }
      return false
    }).finally(() => {
      if (this.write === work) { this.write = undefined; this.set("saving", false) }
    })
    this.write = work
    return work
  }
}

type RestrictionListener = (workspace: string, object?: string, version?: string) => void

type PathObserver = (workspace: string, path: string) => { objectId: string; version?: string }[]

export class DocumentEditors {
  private pathObservers = new Set<PathObserver>()
  onMissingPath(observer: PathObserver) {
    this.pathObservers.add(observer)
    return () => { this.pathObservers.delete(observer) }
  }
  invalidatePath(workspace: string, path: string) {
    return [...this.pathObservers].flatMap(observer => observer(workspace, path))
  }
  private entries = new Map<string, DocumentEditor | AutomationDraft>()
  private draftListeners = new Set<() => void>()
  subscribeDrafts = (listener: () => void) => {
    this.draftListeners.add(listener)
    return () => { this.draftListeners.delete(listener) }
  }
  private changedDrafts() { for (const listener of this.draftListeners) listener() }
  automation(key: string) {
    const entry = this.entries.get(key)
    return entry instanceof DocumentEditor ? undefined : entry
  }
  editAutomation(key: string, create: () => AutomationDraft) {
    if (this.entries.has(key)) return
    this.entries.set(key, create())
    this.changedDrafts()
  }
  resource(key: string) { return this.entries.get(key) }
  editor(key: string) {
    let editor = this.peek(key)
    if (!editor) {
      const [, workspace, object] = key.split("/")
      editor = new DocumentEditor(() => this.restrictResource(workspace, object))
      this.entries.set(key, editor)
    }
    return editor
  }
  private restrictions = new Set<RestrictionListener>()
  onRestriction(callback: RestrictionListener) {
    this.restrictions.add(callback)
    return () => { this.restrictions.delete(callback) }
  }
  restrictResource(workspace: string, object?: string, version?: string) {
    for (const [key, editor] of this.entries) {
      if (!(editor instanceof DocumentEditor)) continue
      const [, space, id] = key.split("/")
      if (space === workspace && (!object || object === id) && (!version || (editor.snapshot.version?.id ?? editor.snapshot.object?.current_version_id) === version)) {
        editor.restrict()
      }
    }
    for (const notify of this.restrictions) notify(workspace, object, version)
  }
  peek(key: string) {
    const entry = this.entries.get(key)
    return entry instanceof DocumentEditor ? entry : undefined
  }
  close(key: string, expected?: DocumentEditor | AutomationDraft) {
    const entry = this.entries.get(key)
    if (!entry || (expected && entry !== expected)) return
    entry.dispose()
    this.entries.delete(key)
    this.changedDrafts()
  }
  promote(from: string, to: string) {
    for (const [key, doc] of this.entries) if (key.startsWith(from + "/")) {
      const next = to + key.slice(from.length)
      if (!this.entries.has(next)) { this.entries.delete(key); this.entries.set(next, doc) }
    }
    this.changedDrafts()
  }
  hasUnsaved(scope: string) {
    for (const [key, editor] of this.entries) if (key.startsWith(scope + "/") && (editor.dirty || editor.snapshot.saving)) return true
    return false
  }
  dropScope(scope: string) { for (const key of this.entries.keys()) if (key.startsWith(scope + "/")) this.close(key) }
  dispose() { for (const value of this.entries.values()) value.dispose(); this.entries.clear(); this.changedDrafts() }
  get dirty() { return [...this.entries.values()].some(entry => entry.dirty) }
}
export const DocumentBook = createContext<DocumentEditors | null>(null)
export const DocumentScope = createContext<string | null>(null)
export const editorKey = (scope: string, workspace?: string, object?: string) => [scope, workspace, object].join("/")
export function useDocumentBook() {
  const book = useContext(DocumentBook)
  if (!book) throw Error("Document editor owner missing")
  return book
}
export function useEditorField<K extends keyof EditorState>(editor: DocumentEditor, key: K) {
  const value = useSyncExternalStore(editor.subscribe, () => editor.snapshot[key])
  const set = useCallback((next: SetStateAction<EditorState[K]>) => editor.set(key, next), [editor, key])
  return [value, set] as const
}

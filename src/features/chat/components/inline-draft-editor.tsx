import { useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref, type ClipboardEventHandler, type KeyboardEventHandler } from "react"
import { createRoot, type Root } from "react-dom/client"
import { useTranslation } from "react-i18next"
import { Compartment, EditorState, StateField, StateEffect, Transaction } from "@codemirror/state"
import { defaultKeymap, history, historyKeymap, insertNewline, invertedEffects, isolateHistory } from "@codemirror/commands"
import { Decoration, EditorView, keymap, placeholder, WidgetType, type DecorationSet } from "@codemirror/view"
import { draftQuotes, type TextQuote } from "@/lib/message-quotes"
import { applyChatInputEdit, type SkillReferenceRange } from "../model/chat-input-references"
import { inputLinks } from "../model/chat-input-links"
import { QuoteChip } from "./quote-preview"

export type InitialDraft = { before: string; skills: SkillReferenceRange[]; at: number }
export type DraftSelection = { from: number; to: number }
export type InlineHandle = {
  selection: () => DraftSelection
  focus: (at?: number) => void
  composing: () => boolean
}
type Atom = TextQuote & { mention?: boolean }
type Labels = { view: string; remove: string; removeMention: string }

export function draftAtoms(text: string): Atom[] {
  const quotes = draftQuotes(text)
  if (!text.includes("](")) return quotes
  const mentions = Array.from(inputLinks(text), ({ from, to, text }) => ({ from, to, text, mention: true }))
  return [...quotes, ...mentions].sort((a, b) => a.from - b.from)
}

function removeAtom(view: EditorView, atom: Atom) {
  if (view.state.readOnly || !view.dom.isConnected) return false
  const { from, to } = atom
  const end = to + (to < view.state.doc.length && view.state.sliceDoc(to, to + 1) === " " ? 1 : 0)
  view.dispatch({ changes: { from, to: end }, selection: { anchor: from }, scrollIntoView: true,
    annotations: [Transaction.userEvent.of("delete"), isolateHistory.of("full")] })
  view.focus()
  return true
}

const roots = new WeakMap<HTMLElement, Root>()

class PreviewWidget extends WidgetType {
  readonly atom: Atom
  readonly labels: Labels
  readonly editable: boolean
  constructor(atom: Atom, labels: Labels, editable: boolean) {
    super()
    this.atom = atom
    this.labels = labels
    this.editable = editable
  }
  eq(other: PreviewWidget) {
    return this.atom.from === other.atom.from && this.atom.to === other.atom.to &&
      this.atom.text === other.atom.text && this.atom.mention === other.atom.mention &&
      this.editable === other.editable && this.labels.remove === other.labels.remove
  }
  toDOM(view: EditorView) {
    const element = document.createElement("span")
    element.contentEditable = "false"
    element.setAttribute(this.atom.mention ? "data-composer-mention" : "data-composer-quote", "")
    const remove = this.editable ? () => {
      if (element.isConnected && view.dom.contains(element)) removeAtom(view, this.atom)
    } : undefined
    const root = createRoot(element)
    roots.set(element, root)
    root.render(this.atom.mention
      ? <span className="chat-inline-mention" title={this.atom.text}>
          <span className="truncate">@{this.atom.text}</span>
          {remove && <button type="button" aria-label={this.labels.removeMention + " " + this.atom.text}
            onPointerDown={e => e.preventDefault()} onClick={remove}>×</button>}
        </span>
      : <QuoteChip text={this.atom.text} remove={remove} labels={this.labels} />)
    return element
  }
  destroy(element: HTMLElement) {
    const root = roots.get(element)
    queueMicrotask(() => root?.unmount())
  }
}

// Inline replacements that contain line breaks must be available in the
// same transaction as the changed text (including undo and composition).
function inlineWidgets(labels: Labels) {
  function widgets(state: EditorState) {
    return Decoration.set(draftAtoms(state.doc.toString()).map(atom => Decoration.replace({
      widget: new PreviewWidget(atom, labels, !state.readOnly),
    }).range(atom.from, atom.to)))
  }
  return StateField.define<DecorationSet>({
    create: widgets,
    update: (ranges, transaction) => transaction.docChanged || transaction.startState.readOnly !== transaction.state.readOnly
      ? widgets(transaction.state) : ranges,
    provide: field => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of(view => view.state.field(field)),
    ],
  })
}

function erase(view: EditorView, backwards: boolean) {
  const selection = view.state.selection.main
  if (!selection.empty || view.composing || view.state.readOnly) return false
  const at = selection.head
  const text = view.state.doc.toString()
  const atom = draftAtoms(text).find(item => backwards
    ? item.to === at || (item.to + 1 === at && text[item.to] === " ")
    : item.from === at)
  return !!atom && removeAtom(view, atom)
}

// Display names are not identities. Record trusted editor ranges alongside
// inverse document changes. Ordinary typing still drops a modified label.
const setSkills = StateEffect.define<SkillReferenceRange[]>()
const skillRanges = StateField.define<SkillReferenceRange[]>({
  create: () => [],
  update(current, transaction) {
    for (let i = transaction.effects.length - 1; i >= 0; i--) {
      const effect = transaction.effects[i]
      if (effect.is(setSkills)) return effect.value
    }
    if (!current.length || !transaction.docChanged) return current
    return applyChatInputEdit({
      text: transaction.startState.doc.toString(), fileReferences: [], skillReferences: current,
    }, transaction.newDoc.toString(), transaction.newSelection.main.head).skillReferences
  },
  provide: field => [
    invertedEffects.of(tr => tr.docChanged || tr.effects.some(effect => effect.is(setSkills))
      ? [setSkills.of(tr.startState.field(field))] : []),
    EditorView.decorations.compute(["doc", field], state => {
      const marks = state.field(field).map(ref =>
        Decoration.mark({ class: "chat-skill-reference", attributes: { "data-chat-skill-reference": "" } }).range(ref.start, ref.end))
      const command = /^\s*\/(?:plan|goal)(?=\s|$)/iu.exec(state.doc.toString())
      if (command && !marks.length) marks.push(Decoration.mark({ class: "chat-command-token" }).range(0, command[0].length))
      return Decoration.set(marks, true)
    }),
  ],
})

function sameSkills(left: SkillReferenceRange[], right: SkillReferenceRange[]) {
  return left.length === right.length && left.every((ref, index) => ref.token === right[index].token &&
    ref.name === right[index].name && ref.start === right[index].start && ref.end === right[index].end)
}

type Props = {
  ref: Ref<InlineHandle>
  text: string
  initial?: InitialDraft
  skills: SkillReferenceRange[]
  readOnly: boolean
  busy: boolean
  label: string
  placeholder: string
  controls?: string
  activeId?: string
  onChange: (text: string, at: number, skills: SkillReferenceRange[]) => void
  onClear: (resumeFocus: boolean) => void
  onCursor: (at: number) => void
  onKey: KeyboardEventHandler<HTMLElement>
  onPaste: ClipboardEventHandler<HTMLElement>
}

// The existing draft is the only saved value. Decorations are a local editing
// view of that same text. Undo, copy and selection all operate on source ranges.
export function InlineDraftEditor({ ref, ...props }: Props) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const latest = useRef(props)
  const focusedBeforeLock = useRef(false)
  const labels = useMemo(() => ({ remove: t("chatSelection.remove"), view: t("chatSelection.view"), removeMention: t("chatSelection.remove") }), [t])
  const replacements = useRef(new Compartment())
  const configuration = useRef(new Compartment())
  useImperativeHandle(ref, () => ({
    selection: () => view.current?.state.selection.main ?? { from: 0, to: 0 },
    focus(at) {
      const editor = view.current
      if (!editor?.dom.isConnected) return
      if (at !== undefined) editor.dispatch({ selection: { anchor: Math.min(at, editor.state.doc.length) }, scrollIntoView: true })
      editor.focus()
    },
    composing: () => !!view.current?.compositionStarted,
  }), [])
  useLayoutEffect(() => { latest.current = props })
  useLayoutEffect(() => {
    const owner = latest.current
    const editor = new EditorView({
      parent: host.current!,
      doc: owner.initial?.before ?? owner.text,
      selection: { anchor: owner.initial?.at ?? owner.text.length },
      extensions: [
        history(), EditorView.lineWrapping, replacements.current.of([]), configuration.current.of([]),
        skillRanges.init(() => owner.initial?.skills ?? owner.skills),
        keymap.of([
          { key: "Shift-Enter", run: insertNewline },
          { key: "Backspace", run: v => erase(v, true) },
          { key: "Delete", run: v => erase(v, false) },
          ...historyKeymap, ...defaultKeymap.filter(k => k.key !== "Enter" && k.key !== "Mod-Enter"),
        ]),
        EditorView.updateListener.of(update => {
          const position = update.state.selection.main.head
          if (update.transactions.some(tr => !tr.annotation(Transaction.remote) &&
              (tr.docChanged || tr.effects.some(effect => effect.is(setSkills))))) {
            latest.current.onChange(update.state.doc.toString(), position, update.state.field(skillRanges))
          } else if (update.selectionSet) latest.current.onCursor(position)
        }),
      ],
    })
    view.current = editor
    return () => { view.current = null; editor.destroy() }
  }, [])
  useLayoutEffect(() => {
    view.current!.dispatch({ effects: replacements.current.reconfigure(inlineWidgets(labels)) })
  }, [labels])
  useLayoutEffect(() => {
    const editor = view.current!
    if (props.busy && !editor.state.readOnly) focusedBeforeLock.current = editor.hasFocus
    editor.dispatch({ effects: configuration.current.reconfigure([
      EditorState.readOnly.of(props.readOnly), EditorView.editable.of(!props.readOnly),
      placeholder(props.placeholder),
      EditorView.contentAttributes.of({
        "data-slot": "input-group-control", tabindex: "0", "aria-label": props.label, "aria-multiline": "true", "aria-readonly": String(props.readOnly),
        "aria-busy": String(props.busy), "spellcheck": "true",
        ...(props.controls ? { "aria-controls": props.controls } : {}),
        ...(props.activeId ? { "aria-activedescendant": props.activeId } : {}),
      }),
    ]) })
  }, [props.readOnly, props.busy, props.label, props.placeholder, props.controls, props.activeId])

  useLayoutEffect(() => {
    const editor = view.current!
    const before = editor.state.doc.toString()
    const next = props.text
    // A clear arriving from admission or command handling starts a fresh
    // history. Local deletion has already updated the editor and is undoable.
    if (!next && before) {
      latest.current.onClear(editor.hasFocus || (focusedBeforeLock.current && document.activeElement === document.body))
      return
    }
    if (!latest.current.busy) focusedBeforeLock.current = false
    if (next === before && sameSkills(editor.state.field(skillRanges), props.skills)) return
    let from = 0
    while (from < before.length && before[from] === next[from]) from++
    let tail = 0
    while (tail < Math.min(before.length, next.length) - from &&
        before[before.length - tail - 1] === next[next.length - tail - 1]) tail++
    editor.dispatch({
      changes: { from, to: before.length - tail, insert: next.slice(from, next.length - tail) },
      selection: { anchor: next.length - tail },
      annotations: [Transaction.remote.of(true), isolateHistory.of("full")], effects: setSkills.of(props.skills),
    })
  }, [props.text, props.skills])
  return <div ref={host} className="chat-composer-input chat-rich-input" data-inline-draft=""
    onKeyDownCapture={event => {
      if (event.target instanceof HTMLElement && event.target.closest("button")) return
      props.onKey(event)
      if (event.defaultPrevented) event.stopPropagation()
    }}
    onPasteCapture={event => {
      props.onPaste(event)
      if (event.defaultPrevented) event.stopPropagation()
    }} />
}

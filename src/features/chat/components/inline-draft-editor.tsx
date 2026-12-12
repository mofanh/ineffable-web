import { useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref, type ClipboardEventHandler, type KeyboardEventHandler } from "react"
import { createRoot, type Root } from "react-dom/client"
import { useTranslation } from "react-i18next"
import { Compartment, EditorState, StateField, Transaction, type Range } from "@codemirror/state"
import { defaultKeymap, history, historyKeymap, insertNewline, isolateHistory } from "@codemirror/commands"
import { Decoration, EditorView, keymap, placeholder, WidgetType, type DecorationSet } from "@codemirror/view"
import { draftQuotes, type TextQuote } from "@/lib/message-quotes"
import type { SkillReferenceRange } from "../model/chat-input-references"
import { inputLinks } from "../model/chat-input-links"
import { QuoteChip } from "./quote-preview"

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

type Props = {
  ref: Ref<InlineHandle>
  text: string
  initial?: { before: string; at: number }
  skills: readonly SkillReferenceRange[]
  readOnly: boolean
  busy: boolean
  label: string
  placeholder: string
  controls?: string
  activeId?: string
  onChange: (text: string, at: number) => void
  onClear: () => void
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
  const labels = useMemo(() => ({ remove: t("chatSelection.remove"), view: t("chatSelection.view"), removeMention: t("chatSelection.remove") }), [t])
  const replacements = useRef(new Compartment())
  const configuration = useRef(new Compartment())
  const rendering = useRef(new Compartment())
  useImperativeHandle(ref, () => ({
    selection: () => view.current?.state.selection.main ?? { from: 0, to: 0 },
    focus(at) {
      const editor = view.current
      if (!editor?.dom.isConnected) return
      if (at !== undefined) editor.dispatch({ selection: { anchor: Math.min(at, editor.state.doc.length) }, scrollIntoView: true })
      editor.focus()
    },
    composing: () => !!view.current?.composing,
  }), [])
  useLayoutEffect(() => { latest.current = props })
  useLayoutEffect(() => {
    const owner = latest.current
    const editor = new EditorView({
      parent: host.current!,
      doc: owner.initial?.before ?? owner.text,
      selection: { anchor: owner.initial?.at ?? owner.text.length },
      extensions: [
        history(), EditorView.lineWrapping, replacements.current.of([]), configuration.current.of([]), rendering.current.of([]),
        keymap.of([
          { key: "Shift-Enter", run: insertNewline },
          { key: "Backspace", run: v => erase(v, true) },
          { key: "Delete", run: v => erase(v, false) },
          ...historyKeymap, ...defaultKeymap.filter(k => k.key !== "Enter" && k.key !== "Mod-Enter"),
        ]),
        EditorView.updateListener.of(update => {
          const position = update.state.selection.main.head
          if (update.docChanged && update.transactions.some(tr => !tr.annotation(Transaction.remote))) {
            latest.current.onChange(update.state.doc.toString(), position)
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
    editor.dispatch({ effects: configuration.current.reconfigure([
      EditorState.readOnly.of(props.readOnly), EditorView.editable.of(!props.readOnly),
      placeholder(props.placeholder),
      EditorView.contentAttributes.of({
        "aria-label": props.label, "aria-multiline": "true", "aria-readonly": String(props.readOnly),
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
    if (!next && before) { latest.current.onClear(); return }
    const spans: Range<Decoration>[] = []
    for (const skill of props.skills) spans.push(Decoration.mark({ class: "chat-skill-reference" }).range(skill.start, skill.end))
    const command = /^\s*\/(?:plan|goal)(?=\s|$)/u.exec(next)
    if (command) spans.push(Decoration.mark({ class: "chat-command-token" }).range(0, command[0].length))
    const effects = rendering.current.reconfigure([
      EditorView.decorations.compute(["doc"], state => state.doc.toString() === next
        ? Decoration.set(spans, true) : Decoration.none),
    ])
    if (next === before) {
      editor.dispatch({ effects })
      return
    }
    let from = 0
    while (from < before.length && before[from] === next[from]) from++
    let tail = 0
    while (tail < Math.min(before.length, next.length) - from &&
        before[before.length - tail - 1] === next[next.length - tail - 1]) tail++
    editor.dispatch({
      changes: { from, to: before.length - tail, insert: next.slice(from, next.length - tail) },
      selection: { anchor: next.length - tail },
      annotations: [Transaction.remote.of(true), isolateHistory.of("full")], effects,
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

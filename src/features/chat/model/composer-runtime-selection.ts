export type ComposerModelSelection = {
  modelProfileId: string
  reasoningEffort?: string
}

export type ComposerRuntimeSelection = ComposerModelSelection & {
  sandboxEnvironmentId: string
}

export type CanonicalComposerRuntimeSelection = ComposerModelSelection & {
  sandboxEnvironmentId: string | null
}

export function resolveConfirmedComposerModelProfileId(
  modelProfileId: string,
  catalogLoaded: boolean,
  availableModelProfileIds: readonly string[]
) {
  if (!catalogLoaded || !availableModelProfileIds.includes(modelProfileId)) {
    return ""
  }
  return modelProfileId
}

type SelectionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

const RUNTIME_SELECTION_DRAFT_VERSION = 1

function selectionScope(conversationId: string | null | undefined) {
  return conversationId ?? "new"
}

function modelStorageKey(conversationId: string | null | undefined) {
  return `ineffable.chat.model.${selectionScope(conversationId)}`
}

function sandboxStorageKey(conversationId: string | null | undefined) {
  return `ineffable.chat.sandbox.${selectionScope(conversationId)}`
}

function draftStorageKey(conversationId: string) {
  return `ineffable.chat.runtime-selection-draft.${conversationId}`
}

function readModelSelection(storage: SelectionStorage, conversationId: string | null | undefined): ComposerModelSelection {
  const raw = storage.getItem(modelStorageKey(conversationId)) ?? ""
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as Partial<ComposerModelSelection>
      if (typeof parsed.modelProfileId === "string" && typeof parsed.reasoningEffort === "string") {
        return { modelProfileId: parsed.modelProfileId, reasoningEffort: parsed.reasoningEffort }
      }
    } catch { /* Prior versions store the profile ID as plain text. */ }
  }
  return { modelProfileId: raw }
}

function writeModelSelection(storage: SelectionStorage, conversationId: string | null, selection: ComposerModelSelection) {
  storage.setItem(modelStorageKey(conversationId), selection.reasoningEffort === undefined
    ? selection.modelProfileId
    : JSON.stringify({ modelProfileId: selection.modelProfileId, reasoningEffort: selection.reasoningEffort }))
}

export function readComposerRuntimeSelectionDraft(
  storage: SelectionStorage,
  conversationId: string
): ComposerRuntimeSelection | null {
  const raw = storage.getItem(draftStorageKey(conversationId))
  if (!raw) return null

  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (
      value.version !== RUNTIME_SELECTION_DRAFT_VERSION ||
      typeof value.modelProfileId !== "string" ||
      typeof value.sandboxEnvironmentId !== "string"
    ) {
      return null
    }
    return {
      modelProfileId: value.modelProfileId,
      ...(typeof value.reasoningEffort === "string" ? { reasoningEffort: value.reasoningEffort } : {}),
      sandboxEnvironmentId: value.sandboxEnvironmentId,
    }
  } catch {
    return null
  }
}

export function readCachedComposerRuntimeSelection(
  storage: SelectionStorage,
  conversationId: string | null | undefined
): ComposerRuntimeSelection {
  if (conversationId) {
    const draft = readComposerRuntimeSelectionDraft(storage, conversationId)
    if (draft) return draft
  }
  return {
    ...readModelSelection(storage, conversationId),
    sandboxEnvironmentId:
      storage.getItem(sandboxStorageKey(conversationId)) ?? "",
  }
}

export function writeComposerRuntimeSelectionDraft(
  storage: SelectionStorage,
  conversationId: string,
  selection: ComposerRuntimeSelection,
  options?: { updateRecent?: boolean }
) {
  storage.setItem(
    draftStorageKey(conversationId),
    JSON.stringify({ version: RUNTIME_SELECTION_DRAFT_VERSION, ...selection })
  )
  if (options?.updateRecent !== false) writeRecentComposerRuntimeSelection(storage, selection)
}

export function writeRecentComposerRuntimeSelection(
  storage: SelectionStorage,
  selection: ComposerRuntimeSelection
) {
  writeModelSelection(storage, null, selection)
  storage.setItem(sandboxStorageKey(null), selection.sandboxEnvironmentId)
}

export function writeCanonicalComposerRuntimeSelection(
  storage: SelectionStorage,
  conversationId: string,
  selection: CanonicalComposerRuntimeSelection
) {
  // An assistant-only history page identifies the model without the input preferences.
  const sameProjectedModel = selection.sandboxEnvironmentId == null &&
    selection.reasoningEffort === undefined &&
    readModelSelection(storage, conversationId).modelProfileId === selection.modelProfileId
  if (!sameProjectedModel) writeModelSelection(storage, conversationId, selection)
  if (selection.sandboxEnvironmentId != null) {
    storage.setItem(
      sandboxStorageKey(conversationId),
      selection.sandboxEnvironmentId
    )
  }
}

export function commitAcceptedComposerRuntimeSelection(
  storage: SelectionStorage,
  conversationId: string,
  selection: ComposerRuntimeSelection,
  options?: { updateRecent?: boolean }
) {
  const draft = readComposerRuntimeSelectionDraft(storage, conversationId)
  writeCanonicalComposerRuntimeSelection(storage, conversationId, selection)
  if (options?.updateRecent !== false) writeRecentComposerRuntimeSelection(storage, selection)
  if (
    !draft ||
    (draft.modelProfileId === selection.modelProfileId &&
      draft.reasoningEffort === selection.reasoningEffort &&
      draft.sandboxEnvironmentId === selection.sandboxEnvironmentId)
  ) {
    storage.removeItem(draftStorageKey(conversationId))
  }
}

export function reconcileCanonicalComposerRuntimeSelection(
  storage: SelectionStorage,
  conversationId: string,
  selection: CanonicalComposerRuntimeSelection
) {
  writeCanonicalComposerRuntimeSelection(storage, conversationId, selection)
  const draft = readComposerRuntimeSelectionDraft(storage, conversationId)
  if (!draft) return true
  if (
    selection.sandboxEnvironmentId != null &&
    draft.modelProfileId === selection.modelProfileId &&
    draft.reasoningEffort === selection.reasoningEffort &&
    draft.sandboxEnvironmentId === selection.sandboxEnvironmentId
  ) {
    storage.removeItem(draftStorageKey(conversationId))
    return true
  }
  return false
}

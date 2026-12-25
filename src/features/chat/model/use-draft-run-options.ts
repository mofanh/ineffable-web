import { useMemo, useSyncExternalStore } from "react"
import type { CapabilityExposureSelection, SandboxPermissionOverride } from "@/lib/api/api-client"
import type { ComposerModelSelection } from "./composer-runtime-selection"

type DirectoryChoice = {
  sessionId: string | null
  draftGeneration: string
  directoryId: string | null
  sandboxOverride: string | null
  locked?: boolean
}
type Options = {
  readOnly?: boolean
  followMachine?: boolean
  sandboxPermission?: SandboxPermissionOverride
  iterationRequested?: boolean
  directory?: DirectoryChoice | null
  model?: ComposerModelSelection
  sandbox?: string
  exposure?: CapabilityExposureSelection
}
type Reservation = { key: string; conversation: Promise<{ id: string }> }

function validExposure(value: CapabilityExposureSelection | undefined) {
  if (!value || !["smart", "clean", "full", "custom"].includes(value.mode)) return false
  const custom = value.custom
  if (!custom) return value.mode !== "custom"
  return Array.isArray(custom.families) && custom.families.every(f => typeof f === "string") &&
    Array.isArray(custom.capabilities) && custom.capabilities.every(key =>
      typeof key?.provider_id === "string" && typeof key.capability_id === "string") &&
    (custom.discovery_scope?.kind === "disabled" || custom.discovery_scope?.kind === "all_authorized" ||
      (custom.discovery_scope?.kind === "families" && Array.isArray(custom.discovery_scope.families) &&
        custom.discovery_scope.families.every(f => typeof f === "string")))
}

function restore(key: string): Options {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "{}") as Options
    const directory = value.directory
    const model = value.model
    const permission = value.sandboxPermission
    return {
      readOnly: value.readOnly === true,
      followMachine: value.followMachine === true,
      sandboxPermission: !value.readOnly && typeof permission?.sandbox_environment_id === "string" &&
        permission.sandbox_environment_id && typeof permission.full_access === "boolean"
        ? { sandbox_environment_id: permission.sandbox_environment_id, full_access: permission.full_access } : undefined,
      iterationRequested: typeof value.iterationRequested === "boolean" ? value.iterationRequested : undefined,
      directory: directory && typeof directory.directoryId === "string" &&
        (directory.sandboxOverride === null || typeof directory.sandboxOverride === "string")
        ? { ...directory, locked: false } : null,
      model: model && typeof model.modelProfileId === "string" &&
        (model.reasoningEffort == null || typeof model.reasoningEffort === "string") ? model : undefined,
      sandbox: typeof value.sandbox === "string" ? value.sandbox : undefined,
      exposure: validExposure(value.exposure) ? value.exposure : undefined,
    }
  } catch { return {} }
}

// The same tab-scoped identity owns draft text and explicit run choices. Only
// creation and send requests can turn these choices into server-side facts.
function createOptions(session: string | null, identity: string) {
  const key = session && "ineffable.composer-draft.v1." + encodeURIComponent(session) + ".options." + identity
  let value = key ? restore(key) : {}
  const listeners = new Set<() => void>()
  function update(patch: Options | null) {
    value = patch ? { ...value, ...patch } : {}
    if (key) {
      try {
        if (patch) sessionStorage.setItem(key, JSON.stringify(value))
        else sessionStorage.removeItem(key)
      } catch { /* Retain the in-memory selection when storage is unavailable. */ }
    }
    listeners.forEach(listener => listener())
  }
  const reservation = { current: null as Reservation | null }
  let created: { reservation: Reservation; id: string } | undefined
  return {
    update,
    reservation,
    // Only the live reservation can bind this draft. Never restore a local
    // conversation id as a permission grant after a reload.
    bindReservation(target: Reservation, id: string) {
      if (reservation.current !== target || created?.reservation === target) return
      created = { reservation: target, id }
      listeners.forEach(listener => listener())
    },
    reservedId: () => created && reservation.current === created.reservation ? created.id : null,
    snapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

class DraftRunOptions {
  private entries = new Map<string, ReturnType<typeof createOptions>>()
  private session: string | null

  constructor(session: string | null) { this.session = session }

  get(id: string) {
    let entry = this.entries.get(id)
    if (!entry) {
      entry = createOptions(this.session, id)
      this.entries.set(id, entry)
    }
    return entry
  }
}

export function useDraftRunOptions(session: string | null, identity: string) {
  const drafts = useMemo(() => new DraftRunOptions(session), [session])
  const entry = useMemo(() => drafts.get(identity), [drafts, identity])
  const options = useSyncExternalStore(entry.subscribe, entry.snapshot)
  const reservedId = useSyncExternalStore(entry.subscribe, entry.reservedId)
  function setDirectory(change: DirectoryChoice | null | ((previous: DirectoryChoice | null) => DirectoryChoice | null)) {
    const directory = typeof change === "function" ? change(entry.snapshot().directory ?? null) : change
    drafts.get(directory?.draftGeneration ?? identity).update({ directory })
  }
  return { entry, options, setDirectory, reservedId }
}

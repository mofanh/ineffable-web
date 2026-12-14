import { useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { AppDialog } from "@/components/app/app-dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getImageReference, type ImageReference } from "@/lib/api/images"
import { normalizeAppError } from "@/lib/app/api-errors"
import { dispatchWorkspaceObjectsChanged } from "@/lib/workspace-events"
import type { WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { attachSandboxFile, SandboxAttachmentFailed } from "../api/sandbox-attachment"
import { createAttachmentId } from "../model/attachment-id"
import { MachineReferenceMenu } from "./machine-reference-menu"
import { WorkspaceFileMenu } from "./workspace-file-menu"

type Machine = { environmentId: string; label: string; status: string }
type TransferSource = { environment: string; path: string }
type Selection = () => { sessionId: string | null; version: number }
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"])

export function ComposerAttachmentPicker({
  token, session, workspace, workspaces, browseWorkspace, machines, preferredMachine,
  machinePath, sourcesLoading, sourceError, reloadSources, selection, attempts,
  openDevice, addFile, addImage, close, restoreFocus,
}: {
  token: string
  session: string
  workspace?: string
  workspaces: { id: string; name: string }[]
  browseWorkspace: boolean
  machines: Machine[]
  preferredMachine?: string
  machinePath?: string
  sourcesLoading: boolean
  sourceError?: string | null
  reloadSources(): void
  selection?: Selection
  attempts: Map<string, string>
  openDevice?: () => void
  addFile(reference: WorkspaceFileReference): void
  addImage?: (image: ImageReference) => void
  close(): void
  restoreFocus(): void
}) {
  const { t } = useTranslation()
  const [environment, setEnvironment] = useState(preferredMachine ?? "")
  const selected = machines.find(machine => machine.environmentId === environment)
    ?? (!environment && machines.length === 1 ? machines[0] : undefined)
  const machineAvailable = Boolean(workspace && machines.length)
  const [sourceChoice, setSource] = useState<"machine" | "workspace">()
  const source = sourceChoice === "workspace" && browseWorkspace ? "workspace" : machineAvailable ? "machine" : "workspace"
  const operation = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState<TransferSource>()
  const availability = useRef({ machine: machineAvailable, workspace: browseWorkspace })
  useLayoutEffect(() => {
    availability.current = { machine: machineAvailable, workspace: browseWorkspace }
  }, [machineAvailable, browseWorkspace])
  useLayoutEffect(() => () => operation.current?.abort(), [])

  async function accept(
    reference: WorkspaceFileReference,
    mime: string | null | undefined,
    signal: AbortSignal,
    ownsSelection: () => boolean,
  ) {
    if (!ownsSelection()) return false
    if (!availability.current[source]) throw Error(t("fileAttachments.sourceUnavailable"))
    if (mime && imageTypes.has(mime)) {
      if (!addImage) throw Error(t("images.limits"))
      const image = await getImageReference(token, {
        workspace_id: reference.workspaceId, object_id: reference.objectId, version_id: reference.versionId,
      }, signal)
      if (!ownsSelection()) return false
      if (!availability.current[source]) throw Error(t("fileAttachments.sourceUnavailable"))
      addImage(image)
    } else {
      addFile(reference)
    }
    close()
    return true
  }

  async function choose(pick: (signal: AbortSignal, ownsSelection: () => boolean) => Promise<unknown>, onFailure?: (error: unknown) => void) {
    if (operation.current) return
    const owner = selection?.()
    const controller = new AbortController()
    const ownsSelection = () => {
      const current = selection?.()
      return !controller.signal.aborted && current?.sessionId === owner?.sessionId && current?.version === owner?.version
    }
    operation.current = controller
    setBusy(true)
    setError("")
    try {
      await pick(controller.signal, ownsSelection)
    } catch (cause) {
      if (!ownsSelection()) return
      onFailure?.(cause)
      setError(normalizeAppError(cause, { fallbackMessage: t("fileAttachments.failed") }).message)
    } finally {
      operation.current = null
      if (ownsSelection()) setBusy(false)
    }
  }

  function fromMachine(environment: string, path: string) {
    if (!workspace) return
    const key = JSON.stringify([environment, path])
    setRetry({ environment, path })
    void choose(async (signal, ownsSelection) => {
      const id = attempts.get(key) ?? createAttachmentId()
      attempts.set(key, id)
      const { reference, mime } = await attachSandboxFile({ token, session, workspace, environment, path, operation: id, signal })
      if (await accept(reference, mime, signal, ownsSelection)) {
        attempts.delete(key)
        dispatchWorkspaceObjectsChanged({ workspaceId: workspace, objectId: reference.objectId, versionId: reference.versionId, action: "create_file", source: "user" })
      }
    }, cause => {
      if (cause instanceof SandboxAttachmentFailed) attempts.delete(key)
    })
  }

  return <AppDialog open title={t("fileAttachments.add")} onOpenChange={value => { if (!value) close() }}
    onCloseAutoFocus={event => { event.preventDefault(); restoreFocus() }}>
    <div className="space-y-3" data-attachment-picker>
      <div className="flex flex-wrap gap-2">
        {machineAvailable && <Button type="button" size="sm" variant={source === "machine" ? "secondary" : "ghost"}
          disabled={busy} aria-pressed={source === "machine"} onClick={() => { setSource("machine"); setError("") }}>{t("fileBrowser.machines")}</Button>}
        {browseWorkspace && <Button type="button" size="sm" variant={source === "workspace" ? "secondary" : "ghost"}
          disabled={busy} aria-pressed={source === "workspace"} onClick={() => { setSource("workspace"); setError("") }}>{t("fileBrowser.spaces")}</Button>}
        {openDevice && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { openDevice(); close() }}>{t("fileAttachments.device")}</Button>}
      </div>
      {sourcesLoading && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {sourceError && <div className="flex items-center gap-2 text-sm text-destructive">
        <span role="alert">{sourceError}</span>
        <Button type="button" size="sm" variant="ghost" onClick={reloadSources}>{t("common.retry")}</Button>
      </div>}
      {busy && <p role="status" className="text-sm text-muted-foreground">{t("fileAttachments.uploading")}</p>}
      {error && <div className="flex items-center gap-2 text-sm text-destructive">
        <span role="alert">{error}</span>
        {source === "machine" && retry && <Button type="button" size="sm" variant="ghost"
          disabled={busy || !machines.some(machine => machine.environmentId === retry.environment)}
          onClick={() => fromMachine(retry.environment, retry.path)}>{t("common.retry")}</Button>}
      </div>}
      {source === "machine" && machineAvailable && <>
        <Select value={selected?.environmentId ?? ""} disabled={busy} onValueChange={value => { setEnvironment(value); setError(""); setRetry(undefined) }}>
          <SelectTrigger aria-label={t("fileAttachments.sandbox")}><SelectValue placeholder={t("fileAttachments.sandbox")} /></SelectTrigger>
          <SelectContent>{machines.map(machine => <SelectItem key={machine.environmentId} value={machine.environmentId}>{machine.label}</SelectItem>)}</SelectContent>
        </Select>
        {selected && <fieldset disabled={busy} className="min-w-0">
          <MachineReferenceMenu key={selected.environmentId} filesOnly token={token} environment={selected.environmentId}
            initialPath={selected.environmentId === preferredMachine ? machinePath ?? "." : "."} query=""
            onSelect={target => fromMachine(target.environment, target.path)} />
        </fieldset>}
      </>}
      {source === "workspace" && browseWorkspace && <fieldset disabled={busy} className="min-w-0">
        <WorkspaceFileMenu accessToken={token} workspaces={workspaces} currentWorkspaceId={workspace} query=""
          onSelect={(reference, mime) => void choose((signal, ownsSelection) => accept(reference, mime, signal, ownsSelection))} />
      </fieldset>}
    </div>
  </AppDialog>
}

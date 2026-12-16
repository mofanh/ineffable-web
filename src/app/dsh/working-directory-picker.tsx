import { useCallback, useEffect, useId, useRef, useState } from "react"
import { ArrowRightIcon, ArrowUpIcon, ChevronRightIcon, EyeIcon, EyeOffIcon, FolderIcon, FolderPlusIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter } from "@/components/app/app-dialog"
import { FormControl, FormField } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useApiResource } from "@/lib/app/use-api-resource"
import { sandboxEnvironmentChoices } from "@/lib/app/sandbox-environments"
import { normalizeAppError } from "@/lib/app/api-errors"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { createMachineDirectory, readMachinePage, type MachineFilePage } from "@/features/workspace/api/sandbox-file-browser"

type Directory = { environment_id: string; path: string; title: string }
type Listing = Extract<MachineFilePage, { kind: "list_dir" }>
type Creation = { environment: string; parent: string; name: string; handle?: string }

function isDirectoryName(name: string) {
  return name !== "" && name !== "." && name !== ".." && !/[/\\]/.test(name) &&
    !Array.from(name).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}

function childPath(parent: string, name: string) {
  return parent === "." ? name : parent + "/" + name
}

export function WorkingDirectoryPicker({ token, preferredEnvironment, onClose, onPick }: {
  token: string
  preferredEnvironment?: string
  onClose(): void
  onPick(directory: Directory): Promise<void>
}) {
  const { t } = useTranslation()
  const environments = useApiResource({
    enabled: true,
    load: useCallback(() => listSandboxWorkspaceEnvironments(token, null), [token]),
  })
  const options = sandboxEnvironmentChoices(environments.data).filter(machine => machine.availability === "ready")
  const [selection, setSelection] = useState({ environment: preferredEnvironment, path: "." })
  // Only the sidebar has no preference. Pin its first choice once, never
  // silently retarget an open browser or a pending write to another machine.
  const firstReady = options[0]?.environmentId
  useEffect(() => {
    if (firstReady) setSelection(previous => previous.environment === undefined
      ? { ...previous, environment: firstReady } : previous)
  }, [firstReady])
  const machine = options.find(item => item.environmentId === selection.environment)
  const environment = machine?.environmentId
  const { path } = selection
  const [address, setAddress] = useState("")
  const [showHidden, setShowHidden] = useState(false)
  const [creation, setCreation] = useState<Creation | null>(null)
  const [listing, setListing] = useState<Listing | null>(null)
  const [handle, setHandle] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef<AbortController | null>(null)
  const environmentLabel = useId()
  const dirty = (address || ".") !== path
  const parts = path === "." ? [] : path.split("/")
  const locked = saving || !!creation?.handle
  const folders = listing?.entries.filter(item => item.is_dir && isDirectoryName(item.name)) ?? []
  const directories = showHidden ? folders : folders.filter(item => !item.name.startsWith("."))
  const hiddenLabel = t(showHidden ? "sidebarDirectory.hideHidden" : "sidebarDirectory.showHidden")

  const read = useCallback(async (env: string, path: string, cursor?: string, existing?: string) => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError("")
    try {
      const result = await readMachinePage(token, env, { operation: "list_dir", path, limit: 100, cursor }, controller.signal, existing)
      if (controller.signal.aborted) return
      if (result.kind === "list_dir") {
        setHandle(null)
        setListing(previous => cursor && previous
          ? { ...result, entries: [...previous.entries, ...result.entries] } : result)
      } else if (result.kind === "pending") setHandle(result.handle)
    } catch (caught) {
      if (!controller.signal.aborted) setError(normalizeAppError(caught).message)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [token])

  useEffect(() => {
    setListing(null)
    setHandle(null)
    if (environment) void read(environment, path)
    return () => pending.current?.abort()
  }, [environment, path, read])

  function navigate(env: string, next: string) {
    setCreation(null)
    setError("")
    setAddress(next === "." ? "" : next)
    if (environment === env && path === next) {
      setListing(null)
      setHandle(null)
      void read(env, next)
      return
    }
    pending.current?.abort()
    setListing(null)
    setHandle(null)
    setSelection({ environment: env, path: next })
  }

  function go() {
    if (!environment || locked) return
    const target = address === "./" || !address ? "." : address.replace(/^\.\//, "").replace(/\/$/, "")
    if (address.startsWith("/") || (target !== "." && !target.split("/").every(isDirectoryName))) {
      setError(t("sidebarDirectory.invalidPath"))
      return
    }
    navigate(environment, target)
  }

  async function create() {
    if (!environment || saving || !creation || dirty || !listing ||
        environment !== creation.environment || path !== creation.parent) return
    if (!creation.name.trim() || !isDirectoryName(creation.name)) {
      setError(t("sidebarDirectory.invalidName"))
      return
    }
    const target = childPath(creation.parent, creation.name)
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setSaving(true)
    setError("")
    try {
      const result = await createMachineDirectory(token, creation.environment, target, controller.signal, creation.handle)
      if (controller.signal.aborted) return
      if (result.kind === "pending") setCreation({ ...creation, handle: result.handle })
      else navigate(environment, target)
    } catch (caught) {
      if (!controller.signal.aborted) {
        setCreation(null)
        setError(normalizeAppError(caught).message)
      }
    } finally {
      setSaving(false)
    }
  }

  const canPick = machine && listing && !loading && !saving && !dirty && !creation && !handle
  async function pick() {
    if (!canPick || !machine) return
    setSaving(true)
    setError("")
    try {
      await onPick({ environment_id: machine.environmentId, path, title: parts.at(-1) ?? machine.label })
    } catch (caught) {
      setError(normalizeAppError(caught).message)
    } finally {
      setSaving(false)
    }
  }

  return <AppDialog open onOpenChange={open => { if (!open && !saving) onClose() }}
    title={t("sidebarDirectory.add")} maxWidth="lg" footer={<AppDialogFooter>
      <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
      <Button type="button" disabled={!canPick} onClick={() => void pick()}>{t("sidebarDirectory.addCurrent")}</Button>
    </AppDialogFooter>}>
    <div className="space-y-3">
      {environments.error && <p role="alert" className="text-sm text-destructive">{environments.error.message}</p>}
      {options.length ? <FormField label={t("sidebarDirectory.machine")} htmlFor={environmentLabel}>
        <FormControl><select id={environmentLabel} className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={environment ?? ""} disabled={locked} onChange={event => navigate(event.target.value, ".")}>
          {!environment && <option value="" disabled>{t(selection.environment ? "interaction.unavailableEnvironment" : "sidebarDirectory.chooseMachine")}</option>}
          {options.map(item => <option key={item.environmentId} value={item.environmentId}>{item.label}</option>)}
        </select></FormControl>
        {!environment && selection.environment && <Button type="button" size="sm" variant="ghost"
          onClick={() => void environments.reload()}>{t("common.retry")}</Button>}
      </FormField> : <p role="status" className="text-sm text-muted-foreground">
        {environments.isLoading ? t("common.loading") : <>
          {!environments.error && t("sidebarDirectory.noEnvironments")}
          <Button type="button" variant="ghost" size="sm" onClick={() => void environments.reload()}>{t("common.retry")}</Button>
        </>}
      </p>}
      {environment && <>
        <div className="flex items-center gap-1.5">
          <Input value={address} onChange={event => setAddress(event.target.value)} disabled={locked || !!creation}
            aria-label={t("sidebarDirectory.address")} placeholder={t("sidebarDirectory.pathHint")} autoComplete="off"
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); go() } }} />
          <Button type="button" variant="outline" size="icon" disabled={locked || !!creation} onClick={go}
            title={t("sidebarDirectory.go")} aria-label={t("sidebarDirectory.go")}><ArrowRightIcon /></Button>
        </div>
        <div className="flex min-w-0 items-center gap-1">
          {parts.length > 0 && <Button type="button" size="icon" variant="ghost" disabled={locked}
            aria-label={t("sidebarDirectory.parent")} title={t("sidebarDirectory.parent")}
            onClick={() => navigate(environment, parts.slice(0, -1).join("/") || ".")}><ArrowUpIcon /></Button>}
          <nav aria-label={t("sidebarDirectory.address")} className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {[t("sidebarDirectory.root"), ...parts].map((name, i) => <span key={i} className="flex min-w-0 max-w-full items-center gap-1">
              {i > 0 && <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />}
              <button type="button" title={name} className="truncate rounded px-1 py-1.5 text-sm hover:bg-accent aria-[current=page]:font-medium"
                aria-current={i === parts.length ? "page" : undefined} disabled={locked}
                onClick={() => navigate(environment, parts.slice(0, i).join("/") || ".")}>{name}</button>
            </span>)}
          </nav>
          <Button type="button" variant="ghost" size="icon" aria-pressed={showHidden} aria-label={hiddenLabel}
            title={hiddenLabel} onClick={() => setShowHidden(value => !value)}>
            {showHidden ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={locked || !listing || loading || !!handle || dirty || !!creation}
            onClick={() => { setError(""); setCreation({ environment, parent: path, name: "" }) }}><FolderPlusIcon />{t("sidebarDirectory.newFolder")}</Button>
        </div>
        {creation && <div className="flex items-center gap-1.5">
          <Input autoFocus value={creation.name} onChange={event => setCreation({ ...creation, name: event.target.value })}
            disabled={locked} aria-label={t("sidebarDirectory.folderName")} placeholder={t("sidebarDirectory.folderName")}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void create() } }} />
          <Button type="button" size="sm" disabled={saving || !creation.name.trim()} onClick={() => void create()}>
            {t(creation.handle ? "sidebarDirectory.observe" : "sidebarDirectory.create")}
          </Button>
          {!locked && <Button type="button" variant="ghost" size="sm" onClick={() => { setCreation(null); setError("") }}>{t("common.cancel")}</Button>}
        </div>}
        <div className="max-h-64 min-h-24 overflow-y-auto rounded-md border p-1" aria-busy={loading}>
          {directories.map(item => <Button key={item.path} type="button" variant="ghost"
            className="flex w-full justify-start" disabled={locked}
            onClick={() => navigate(environment, childPath(path, item.name))}>
            <FolderIcon aria-hidden="true" /><span className="truncate">{item.name}</span>
          </Button>)}
          {listing && !directories.length && !handle && !loading && (folders.length
            ? <Button type="button" variant="ghost" className="w-full text-muted-foreground" onClick={() => setShowHidden(true)}>
              {t("sidebarDirectory.onlyHidden")}
            </Button>
            : !listing.next_cursor && <p role="status" className="p-4 text-center text-sm text-muted-foreground">{t("sidebarDirectory.empty")}</p>)}
          {handle && <Button type="button" variant="ghost" disabled={loading || locked}
            onClick={() => void read(environment, path, listing?.next_cursor, handle)}>{t("workbench.resumeRead")}</Button>}
          {!handle && listing?.next_cursor && <Button type="button" variant="ghost" disabled={loading || locked}
            onClick={() => void read(environment, path, listing.next_cursor)}>{t("common.loadMore")}</Button>}
          {loading && <p role="status" className="p-2 text-sm text-muted-foreground">{t("common.loading")}</p>}
          {!listing && !loading && !handle && error && <Button type="button" variant="ghost" onClick={go}>{t("common.retry")}</Button>}
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  </AppDialog>
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import {
  ArrowRightIcon, ArrowUpIcon, ChevronLeftIcon, ChevronRightIcon, EyeIcon, EyeOffIcon,
  FolderIcon, FolderPlusIcon, HardDriveIcon, LaptopIcon, SearchIcon, SquarePenIcon, XIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter } from "@/components/app/app-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { createMachineDirectory } from "@/features/workspace/api/sandbox-file-browser"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { sandboxEnvironmentChoices } from "@/lib/app/sandbox-environments"
import { useApiResource } from "@/lib/app/use-api-resource"
import { cn } from "@/lib/utils"
import { DirectoryColumn } from "./directory-column"
import { childPath, isDirectoryName, parentPath, useDirectoryColumns } from "./use-directory-columns"

type Directory = { environment_id: string; path: string; title: string }
type PickerProps = {
  token: string
  preferredEnvironment?: string
  onClose(): void
  onPick(directory: Directory): Promise<void>
}

export function WorkingDirectoryPicker({ token, preferredEnvironment, onClose, onPick }: PickerProps) {
  const { t } = useTranslation()
  const { currentSessionId } = useAuthSession()
  const environments = useApiResource({
    enabled: true,
    load: useCallback(() => listSandboxWorkspaceEnvironments(token, null), [token]),
  })
  const options = sandboxEnvironmentChoices(environments.data).filter(machine => machine.availability === "ready")
  const [choice, choose] = useState(preferredEnvironment)
  const firstReady = options[0]?.environmentId
  useEffect(() => {
    if (firstReady) choose(previous => previous ?? firstReady)
  }, [firstReady])
  const machine = options.find(item => item.environmentId === choice)
  const environment = machine?.environmentId ?? ""
  const select = (locked: boolean) => <label className="flex min-w-0 items-center gap-2 rounded-md bg-muted/60 px-2.5">
    <LaptopIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    <select aria-label={t("sidebarDirectory.machine")} className="h-9 w-full min-w-0 truncate bg-transparent text-sm font-medium"
      value={environment} disabled={locked} onChange={event => choose(event.target.value)}>
      {!environment && <option value="" disabled>{t(choice ? "interaction.unavailableEnvironment" : "sidebarDirectory.chooseMachine")}</option>}
      {options.map(item => <option key={item.environmentId} value={item.environmentId}>{item.label}</option>)}
    </select>
  </label>
  if (!machine || !currentSessionId) return <AppDialog open title={t("sidebarDirectory.add")} maxWidth="lg"
    onOpenChange={open => { if (!open) onClose() }}>
    {options.length > 0 && select(false)}
    <p role="status" className="py-2 text-sm text-muted-foreground">
      {environments.error?.message ?? t(environments.isLoading ? "common.loading"
        : choice ? "interaction.unavailableEnvironment" : "sidebarDirectory.noEnvironments")}
    </p>
    {!environments.isLoading && <Button type="button" variant="outline" onClick={() => void environments.reload()}>{t("common.retry")}</Button>}
  </AppDialog>
  return <DirectoryBrowser key={JSON.stringify([currentSessionId, environment, machine.providerId])}
    token={token} environment={environment} label={machine.label} select={select} onClose={onClose} onPick={onPick} />
}

function DirectoryBrowser({ token, environment, label, select, onPick, onClose }: PickerProps & {
  environment: string
  label: string
  select(locked: boolean): ReactNode
}) {
  const { t } = useTranslation()
  const { workingDirectories } = useConversationSession()
  const shortcuts = workingDirectories.filter(item => item.environment_id === environment && item.path !== ".")
  const [history, setHistory] = useState({ paths: ["."], index: 0 })
  const path = history.paths[history.index]
  const [reload, setReload] = useState(0)
  const [address, setAddress] = useState<string | null>(null)
  const [filter, setFilter] = useState("")
  const [showHidden, setShowHidden] = useState(false)
  const [creation, setCreation] = useState<{ name: string; handle?: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const pending = useRef<AbortController | null>(null)

  useLayoutEffect(() => () => pending.current?.abort(), [])
  const { paths, pages, read } = useDirectoryColumns(token, environment, path, reload)
  const page = pages.get(path)
  const listing = page?.listing
  const parts = path === "." ? [] : path.split("/")
  const currentAddress = path === "." ? "" : path
  const locked = saving || !!creation?.handle
  const ready = !!listing && !page.loading && !page.handle && !page.error && !locked &&
    address === null && !creation
  const rootLabel = t("sidebarDirectory.sandboxRoot")
  const hiddenLabel = t(showHidden ? "sidebarDirectory.hideHidden" : "sidebarDirectory.showHidden")

  function navigate(next: string, index?: number) {
    setCreation(null)
    setError("")
    setNotice("")
    setFilter("")
    setAddress(null)
    if (next === path) setReload(value => value + 1)
    else if (index != null) setHistory({ ...history, index })
    else {
      const paths = [...history.paths.slice(0, history.index + 1), next].slice(-64)
      setHistory({ paths, index: paths.length - 1 })
    }
  }

  function go() {
    if (locked || address === null) return
    if (address === ".." || address === "../") {
      if (path !== ".") return navigate(parentPath(path))
      setAddress(null)
      setError("")
      setNotice(t("sidebarDirectory.atRoot"))
      return
    }
    const target = address === "./" || !address ? "." : address.replace(/^\.\//, "").replace(/\/$/, "")
    if (address.startsWith("/") || (target !== "." && !target.split("/").every(isDirectoryName))) {
      setError(t("sidebarDirectory.invalidPath"))
      return
    }
    navigate(target)
  }

  async function create() {
    if (saving || !creation || !listing) return
    if (!creation.name.trim() || !isDirectoryName(creation.name)) {
      setError(t("sidebarDirectory.invalidName"))
      return
    }
    const target = childPath(path, creation.name)
    const controller = new AbortController()
    pending.current = controller
    setSaving(true)
    setError("")
    try {
      const result = await createMachineDirectory(token, environment, target, controller.signal, creation.handle)
      if (controller.signal.aborted) return
      if (result.kind === "pending") setCreation({ ...creation, handle: result.handle })
      else {
        void read(path)
        navigate(target)
      }
    } catch (caught) {
      if (!controller.signal.aborted) {
        setCreation(null)
        setError(normalizeAppError(caught).message)
      }
    } finally {
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  async function pick() {
    if (!ready) return
    setSaving(true)
    setError("")
    try {
      await onPick({ environment_id: environment, path, title: parts.at(-1) ?? label })
    } catch (caught) {
      setError(normalizeAppError(caught).message)
    } finally {
      setSaving(false)
    }
  }

  function location(name: string, icon: ReactNode, active: boolean, action: () => void, title?: string) {
    return <button type="button" disabled={locked} aria-current={active || undefined} title={title ?? name}
      onClick={action} className={cn("flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-blue-500",
        active ? "bg-black/8 font-medium dark:bg-white/10" : "hover:bg-muted")}>
      {icon}<span className="truncate">{name}</span>
    </button>
  }

  const showAddress = () => {
    setError("")
    setNotice("")
    setAddress(currentAddress)
  }
  const closeAddress = () => { setAddress(null); setError("") }
  const atRoot = path === "."
  const header = <div className="flex min-w-0 items-center gap-1">
    <Button type="button" size="icon" variant="ghost" aria-label={t("sidebarDirectory.back")} title={t("sidebarDirectory.back")}
      disabled={locked || !history.index} onClick={() => navigate(history.paths[history.index - 1], history.index - 1)}><ChevronLeftIcon /></Button>
    <Button type="button" size="icon" variant="ghost" aria-label={t("sidebarDirectory.forward")} title={t("sidebarDirectory.forward")}
      disabled={locked || history.index >= history.paths.length - 1}
      onClick={() => navigate(history.paths[history.index + 1], history.index + 1)}><ChevronRightIcon /></Button>
    <Button type="button" size="icon" variant="ghost" disabled={locked || atRoot}
      aria-label={t("sidebarDirectory.parent")} title={t("sidebarDirectory.parent")}
      onClick={() => navigate(parentPath(path))}><ArrowUpIcon /></Button>
    <div className="min-w-0 flex-1">{select(locked)}</div>
    <Button type="button" size="icon" variant="ghost" aria-pressed={showHidden}
      aria-label={hiddenLabel} title={hiddenLabel} onClick={() => setShowHidden(value => !value)}>
      {showHidden ? <EyeOffIcon /> : <EyeIcon />}
    </Button>
  </div>

  return <AppDialog open onOpenChange={open => { if (!open && !saving) onClose() }}
    onEscapeKeyDown={event => {
      if (event.isComposing) { event.preventDefault(); return }
      if (address !== null || (creation && !locked)) {
        event.preventDefault()
        closeAddress()
        setCreation(null)
      }
    }}
    title={t("sidebarDirectory.add")} maxWidth="4xl" fullscreenOnMobile footer={<AppDialogFooter className="max-md:px-3">
      <Button type="button" size="sm" variant="outline" className="me-auto max-md:h-10" disabled={!ready}
        onClick={() => { setError(""); setNotice(""); setCreation({ name: "" }) }}><FolderPlusIcon />{t("sidebarDirectory.newFolder")}</Button>
      <Button type="button" variant="outline" className="min-w-16 max-md:h-10" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
      <Button type="button" className="min-w-20 bg-blue-600 text-white hover:bg-blue-700 max-md:h-10" disabled={!ready}
        onClick={() => void pick()}>{t(saving ? "common.loading" : "sidebarDirectory.addCurrent")}</Button>
    </AppDialogFooter>}>
    <div className="-m-4 flex min-w-0 flex-col sm:-m-5"
      onKeyDown={e => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "l" && !locked && !creation) {
          e.preventDefault()
          showAddress()
        }
      }}>
      <div className="flex min-w-0 flex-col gap-2 border-b p-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 md:w-[60%]">{header}</div>
        <div className="flex min-w-0 gap-2">
          <label className="relative min-w-0 flex-1 md:w-52">
            <SearchIcon aria-hidden="true" className="absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" className="h-9 ps-8 md:h-8" placeholder={t("sidebarDirectory.filter")} aria-label={t("sidebarDirectory.filter")}
              value={filter} onChange={event => setFilter(event.target.value)} disabled={locked || !!creation} />
          </label>
        </div>
      </div>
      <div className="flex h-[clamp(14rem,42dvh,26rem)] min-w-0 max-md:h-[50dvh]">
        <aside className="w-44 shrink-0 space-y-0.5 overflow-y-auto border-r bg-muted/45 p-2 max-md:hidden">
          <div className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">{t("sidebarDirectory.places")}</div>
          {location(rootLabel, <HardDriveIcon />, atRoot, () => navigate("."))}
          {!!shortcuts.length && <div className="px-2 pt-4 pb-1.5 text-xs font-medium text-muted-foreground">{t("sidebarDirectory.saved")}</div>}
          {shortcuts.map(item => <div key={item.id}>
            {location(item.title, <FolderIcon />, path === item.path, () => navigate(item.path), item.path)}
          </div>)}
        </aside>
        {paths.map((dir, index) => <DirectoryColumn key={dir}
              path={dir} page={pages.get(dir)} selected={paths[index + 1]?.split("/").at(-1)}
              current={dir === path} highlighted={index === paths.length - 2}
              showHidden={showHidden} locked={locked} filter={dir === path ? filter : ""}
              navigate={navigate} read={read} reveal={() => setShowHidden(true)}
              parent={() => navigate(dir === path ? parentPath(path) : dir)} />)}
      </div>
      <div className="min-w-0 space-y-1.5 border-t px-3 py-2">
        {creation ? <div className="flex items-center gap-1.5">
          <Input autoFocus value={creation.name} onChange={event => setCreation({ name: event.target.value })}
            disabled={locked} aria-label={t("sidebarDirectory.folderName")} placeholder={t("sidebarDirectory.folderName")}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void create() } }} />
          <Button type="button" size="sm" disabled={saving || !creation.name.trim()} onClick={() => void create()}>
            {t(creation.handle ? "sidebarDirectory.observe" : "sidebarDirectory.create")}
          </Button>
          {!locked && <Button type="button" variant="ghost" size="icon" aria-label={t("sidebarDirectory.cancelCreate")}
            onClick={() => { setCreation(null); setError("") }}><XIcon /></Button>}
        </div> : address !== null ? <div className="flex min-w-0 items-center gap-1.5">
          <Input autoFocus value={address} onChange={event => { setAddress(event.target.value); setError("") }}
            aria-label={t("sidebarDirectory.address")} placeholder={t("sidebarDirectory.pathHint")} autoComplete="off"
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === "Enter") { event.preventDefault(); go() }
            }} />
          <Button type="button" variant="outline" size="icon" onClick={go}
            title={t("sidebarDirectory.go")} aria-label={t("sidebarDirectory.go")}><ArrowRightIcon /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label={t("sidebarDirectory.cancelPath")} onClick={closeAddress}><XIcon /></Button>
        </div> : <div className="flex items-center gap-1">
          <nav aria-label={t("sidebarDirectory.address")} className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
            {[rootLabel, ...parts].map((name, i) => <span key={i} className="flex min-w-0 max-w-full items-center gap-1">
              {i > 0 && <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />}
              <button type="button" title={name} className="truncate rounded px-1 py-1.5 text-muted-foreground hover:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground"
                aria-current={i === parts.length ? "page" : undefined} disabled={locked}
                onClick={() => navigate(parts.slice(0, i).join("/") || ".")}>{name}</button>
            </span>)}
          </nav>
          <Button type="button" size="icon" variant="ghost" disabled={locked} title={t("sidebarDirectory.editPath")}
            aria-label={t("sidebarDirectory.editPath")} onClick={showAddress}><SquarePenIcon /></Button>
        </div>}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>}
      </div>
    </div>
  </AppDialog>
}

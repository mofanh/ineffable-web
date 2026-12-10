import { forwardRef, useEffect, useImperativeHandle, useState } from "react"
import { FileIcon, FolderIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { FileTarget } from "@/app/dsh/resource-address"
import { Button } from "@/components/ui/button"
import { readMachinePage, type MachineFilePage } from "@/features/workspace/api/sandbox-file-browser"
import { normalizeAppError } from "@/lib/app/api-errors"
import type { FileMenuHandle } from "./workspace-file-menu"

type MachineTarget = Extract<FileTarget, { kind: "machine" }>
type Listing = Extract<MachineFilePage, { kind: "list_dir" }>

export const MachineReferenceMenu = forwardRef<FileMenuHandle, {
  token: string
  environment: string
  initialPath: string
  query: string
  filesOnly?: boolean
  onSelect(target: MachineTarget): void
}>(function MachineReferenceMenu({ token, environment, initialPath, query, filesOnly = false, onSelect }, ref) {
  const { t } = useTranslation()
  const [parents, setParents] = useState<string[]>([])
  const [cursor, setCursor] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [continuation, setContinuation] = useState<{ key: string; handle: string }>()
  const [index, setIndex] = useState(0)
  const path = parents.at(-1) ?? initialPath
  const key = JSON.stringify([token, environment, path, cursor, revision])
  const [result, setResult] = useState<{ key: string; page?: Listing; pending?: string; error?: string }>()
  const current = result?.key === key ? result : undefined
  const handle = current?.pending
  const resume = continuation?.key === key ? continuation : undefined
  const entries = current?.page?.entries.filter(entry => entry.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) ?? []
  useEffect(() => {
    const controller = new AbortController()
    void readMachinePage(token, environment, { operation: "list_dir", path, limit: 100, cursor }, controller.signal, resume?.handle).then(page => {
      if (controller.signal.aborted) return
      if (page.kind === "list_dir") { setResult({ key, page }); setIndex(0) }
      else if (page.kind === "pending") setResult({ key, pending: page.handle })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, error: normalizeAppError(error).message })
    })
    return () => controller.abort()
  }, [cursor, environment, key, path, resume, token])

  function insert(path: string, directory: boolean) {
    if (filesOnly && directory) {
      openDirectory(path)
      return
    }
    onSelect({ kind: "machine", environment, path, directory })
  }

  function openDirectory(directory: string) {
    setParents(current => [...current, directory]); setCursor(undefined); setContinuation(undefined)
  }

  useImperativeHandle(ref, () => ({ keyDown(event) {
    if (!entries.length) return false
    const active = entries[index] ?? entries[0]
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      setIndex((entries.indexOf(active) + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length)
      return true
    }
    if (event.key === "Enter" || event.key === "Tab") { insert(active.path, active.is_dir); return true }
    if (event.key === "ArrowRight" && active.is_dir) {
      openDirectory(active.path); return true
    }
    return false
  } }))

  return <div className="rounded-xl border bg-popover p-2 shadow-lg" data-machine-reference-menu>
    <div className="flex items-center gap-2 px-1 pb-1">
      {parents.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => { setParents(current => current.slice(0, -1)); setCursor(undefined); setContinuation(undefined) }}>{t("fileReferences.up")}</Button>}
      <span className="min-w-0 flex-1 truncate text-xs" title={path}>{path}</span>
      {!filesOnly && current?.page && <Button type="button" size="sm" variant="ghost" onClick={() => insert(path, true)}>{t("machineReferences.useDirectory")}</Button>}
    </div>
    {current?.error ? <div role="alert" className="px-2 text-sm">{current.error} <Button size="sm" type="button" variant="ghost" onClick={() => setRevision(value => value + 1)}>{t("common.retry")}</Button></div>
      : handle ? <Button type="button" size="sm" variant="ghost" onClick={() => { setResult({ key }); setContinuation({ key, handle }) }}>{t("workbench.resumeRead")}</Button>
        : !current?.page ? <p role="status" className="px-2 text-sm">{t("common.loading")}</p>
          : <div role="listbox" aria-label={t("fileBrowser.machines")} className="max-h-56 overflow-y-auto">
            {entries.map((entry, position) => <div key={entry.path} className="flex items-center">
              <button type="button" role="option" aria-selected={position === index} title={entry.path} onMouseDown={filesOnly ? undefined : event => event.preventDefault()}
                className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-sm aria-selected:bg-accent hover:bg-accent"
                onClick={() => insert(entry.path, entry.is_dir)}>
                {entry.is_dir ? <FolderIcon className="size-4 shrink-0" /> : <FileIcon className="size-4 shrink-0" />}
                <span className="truncate">{entry.name}</span>
              </button>
              {!filesOnly && entry.is_dir && <Button type="button" size="sm" variant="ghost" onClick={() => openDirectory(entry.path)}>{t("workspace.actions.openFolder")}</Button>}
            </div>)}
            {!entries.length && <p className="px-2 text-sm text-muted-foreground">{t("fileReferences.empty")}</p>}
          </div>}
    {current?.page?.next_cursor && <Button type="button" size="sm" variant="ghost" onClick={() => { setCursor(current.page!.next_cursor); setContinuation(undefined) }}>{t("common.loadMore")}</Button>}
  </div>
})

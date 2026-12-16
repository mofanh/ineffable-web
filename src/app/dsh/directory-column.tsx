import { useLayoutEffect, useRef, type KeyboardEvent } from "react"
import { ChevronRightIcon, FileIcon, FolderIcon, LoaderCircleIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { childPath, isDirectoryName, type DirectoryPage } from "./use-directory-columns"

type ColumnProps = {
  path: string
  page?: DirectoryPage
  selected?: string
  current: boolean
  highlighted: boolean
  showHidden: boolean
  locked: boolean
  filter: string
  navigate(path: string): void
  read(path: string, page?: DirectoryPage): void
  reveal(): void
  parent(): void
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>, parent: () => void) {
  if (event.key === "ArrowLeft") {
    event.preventDefault()
    parent()
    return
  }
  const row = event.currentTarget
  if (event.key === "ArrowRight") {
    event.preventDefault()
    row.click()
    return
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  event.preventDefault()
  const rows = Array.from(row.parentElement!.querySelectorAll<HTMLButtonElement>("button[data-folder]:enabled"))
  rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)]?.focus()
}

export function DirectoryColumn({
  path, page, selected, current, highlighted, showHidden, locked, filter, navigate, read, reveal, parent,
}: ColumnProps) {
  const { t } = useTranslation()
  const scroller = useRef<HTMLDivElement>(null)
  const entries = page?.listing?.entries.filter(entry => isDirectoryName(entry.name)) ?? []
  const visible = showHidden ? entries : entries.filter(entry => !entry.name.startsWith(".") || entry.name === selected)
  const query = filter.trim().toLocaleLowerCase()
  const matches = query ? visible.filter(entry => entry.name.toLocaleLowerCase().includes(query)) : visible
  const hasHidden = visible.length < entries.length
  const folders = matches.filter(entry => entry.is_dir)
  const files = matches.filter(entry => !entry.is_dir)
  const pending = !page || page.loading
  const canLoad = page?.listing?.next_cursor || page?.handle
  const name = path === "." ? t("sidebarDirectory.sandboxRoot") : path.split("/").at(-1)
  useLayoutEffect(() => {
    const column = scroller.current
    if (!column) return
    const row = column.querySelector<HTMLElement>('[aria-current="true"]')
    if (row) {
      const y = row.getBoundingClientRect().top - column.getBoundingClientRect().top
      if (y < 0 || y + row.offsetHeight > column.clientHeight) column.scrollTop += y - column.clientHeight / 2
    }
  }, [selected, page?.listing])
  useLayoutEffect(() => { scroller.current?.scrollTo(0, 0) }, [query])
  return <div ref={scroller} aria-label={name} role="group" aria-busy={pending} data-directory-column={path}
    className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-1.5", !current && "max-md:hidden border-r")}>
    {folders.map(entry => <button key={entry.name} type="button" disabled={locked} title={entry.name}
      data-folder="" aria-current={entry.name === selected || undefined}
      onClick={() => navigate(childPath(path, entry.name))}
      onKeyDown={event => moveFocus(event, parent)}
      className={cn("flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 max-md:min-h-11",
        entry.name !== selected ? "hover:bg-muted" : highlighted ? "bg-blue-600 text-white" : "bg-muted text-foreground")}>
      <FolderIcon className="size-4 shrink-0 fill-sky-300 text-sky-500" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
      <ChevronRightIcon className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
    </button>)}
    {files.map(file => <div key={file.name} title={file.name} aria-disabled="true"
      className="flex h-8 items-center gap-2 px-2 text-sm text-muted-foreground/70">
      <FileIcon className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span>
    </div>)}
    {!pending && !page.error && !folders.length && !canLoad && (query
      ? !files.length && <p className="p-3 text-center text-sm text-muted-foreground">{t("sidebarDirectory.noMatches")}</p>
      : hasHidden ? <Button type="button" variant="ghost" disabled={locked}
          className="h-auto w-full whitespace-normal py-3 text-muted-foreground" onClick={reveal}>
          {t("sidebarDirectory.onlyHidden")}
        </Button>
        : !files.length && <p role="status" className="p-3 text-center text-sm text-muted-foreground">{t("sidebarDirectory.empty")}</p>)}
    {page?.error && <p role="alert" className="p-2 text-sm wrap-anywhere text-destructive">{page.error}</p>}
    {!pending && (canLoad || page.error) && <Button type="button" variant="ghost" disabled={locked}
      className="w-full" onClick={() => read(path, page)}>
      {t(page.handle ? "workbench.resumeRead" : page.error ? "common.retry" : "common.loadMore")}
    </Button>}
    {pending && <div role="status" className="flex justify-center p-4 text-muted-foreground">
      <LoaderCircleIcon className="size-4 animate-spin" /><span className="sr-only">{t("common.loading")}</span>
    </div>}
  </div>
}

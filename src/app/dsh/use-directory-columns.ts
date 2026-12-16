import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { readMachinePage, type MachineFilePage } from "@/features/workspace/api/sandbox-file-browser"
import { normalizeAppError } from "@/lib/app/api-errors"

type Listing = Extract<MachineFilePage, { kind: "list_dir" }>
export type DirectoryPage = { listing?: Listing; handle?: string; loading?: boolean; error?: string }

export function isDirectoryName(name: string) {
  return name !== "" && name !== "." && name !== ".." && !/[/\\]/.test(name) &&
    !Array.from(name).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}

export function childPath(parent: string, name: string) {
  return parent === "." ? name : parent + "/" + name
}

export function parentPath(path: string) {
  const index = path.lastIndexOf("/")
  return index < 0 ? "." : path.slice(0, index)
}

function visiblePaths(path: string) {
  const paths = [path]
  while (paths.length < 3 && paths[0] !== ".") paths.unshift(parentPath(paths[0]))
  return paths
}

// One mounted browser belongs to one machine. A different directory can reuse
// a visible parent listing for navigation, never as proof that it can be opened.
export function useDirectoryColumns(token: string, environment: string, path: string, reload: number) {
  const paths = useMemo(() => environment ? visiblePaths(path) : [], [environment, path])
  const [pages, setPages] = useState(new Map<string, DirectoryPage>())
  const requests = useRef(new Map<string, AbortController>())
  const read = useCallback(async (dir: string, page?: DirectoryPage) => {
    const active = requests.current
    active.get(dir)?.abort()
    const controller = new AbortController()
    active.set(dir, controller)
    const update = (value: DirectoryPage) => {
      if (!controller.signal.aborted) setPages(prev => new Map(prev).set(dir, value))
    }
    const listing = page?.listing
    update({ listing, loading: true })
    try {
      const result = await readMachinePage(token, environment, {
        operation: "list_dir", path: dir, limit: 100, cursor: listing?.next_cursor,
      }, controller.signal, page?.handle)
      if (result.kind === "list_dir") {
        update({ listing: listing ? { ...result, entries: [...listing.entries, ...result.entries] } : result })
      } else if (result.kind === "pending") update({ listing, handle: result.handle })
    } catch (caught) {
      if (!controller.signal.aborted) update({ ...page, error: normalizeAppError(caught).message })
    } finally {
      if (active.get(dir) === controller) active.delete(dir)
    }
  }, [token, environment])

  useLayoutEffect(() => {
    const active = requests.current
    return () => { active.forEach(request => request.abort()); active.clear() }
  }, [read])

  useLayoutEffect(() => {
    const active = requests.current
    for (const [dir, controller] of active) {
      if (!paths.includes(dir)) {
        controller.abort()
        active.delete(dir)
      }
    }
    // Clear stale readiness before paint, including on a return to a visible parent.
    setPages(prev => new Map([...prev].filter(([dir]) => paths.includes(dir) && dir !== path)))
    if (environment) void read(path)
  }, [paths, path, read, reload, environment])

  useEffect(() => {
    for (const dir of paths) {
      if (dir !== path && !pages.has(dir) && !requests.current.has(dir)) void read(dir)
    }
  }, [pages, paths, path, read])

  return { paths, pages, read }
}

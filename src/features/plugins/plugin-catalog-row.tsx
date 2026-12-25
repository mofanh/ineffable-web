import { useId, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { ChevronRight } from "lucide-react"

// Both surfaces consume the same contribution. Only the selected detail mounts
// its settings and capability queries. Executable UI comes from the host.
export type PluginEntry = {
  id: string
  kind: "builtin" | "source" | "installed" | "available"
  title: string
  description: string
  keywords?: string[]
  icon: ReactNode
  version?: string
  status?: ReactNode
  action?: ReactNode
  attributes?: Record<`data-${string}`, string>
  detail: {
    description?: string
    actions?: ReactNode
    content: ReactNode
  }
}

export function PluginArtwork({ icon }: { icon: ReactNode }) {
  return <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-[14px] border border-border/75 [&>svg]:size-[22px] max-sm:size-10">
    {icon}
  </span>
}

// Row spacing and icon frame follow DeepSeek Harness PluginManagerPage.module.css (MIT).
export function PluginCatalogRow({ entry, listKey, remember }: {
  entry: PluginEntry
  listKey: string
  remember: (link: HTMLAnchorElement) => void
}) {
  const id = useId()
  const { title, description, status, version, icon, action } = entry
  return (
    <li {...entry.attributes} className="-mx-2 min-w-0 rounded-xl px-2 motion-safe:transition-colors [@media(hover:hover)]:hover:bg-muted/60">
      <div className="flex min-w-0 items-center gap-4">
        <Link to={"/plugins?plugin=" + encodeURIComponent(entry.id)}
          state={{ fromPluginList: listKey }} data-plugin-link={entry.id}
          data-builtin-plugin={entry.kind === "builtin" ? entry.id : undefined}
          onClick={event => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) remember(event.currentTarget)
          }}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3.5 py-2 text-start outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:py-1"
          aria-labelledby={id} aria-describedby={status ? id + "-description " + id + "-status" : id + "-description"}>
          <PluginArtwork icon={icon} />
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span id={id} className="text-sm leading-5 font-medium wrap-anywhere">{title}</span>
              {version && <span className="text-xs leading-4 wrap-anywhere text-muted-foreground">{version}</span>}
            </span>
            <span id={id + "-description"} className="line-clamp-2 text-[13px] leading-[18px] wrap-anywhere text-muted-foreground">{description}</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
        {action && <div className="flex shrink-0 items-center gap-2 sm:me-1">{action}</div>}
      </div>
      {status && <p id={id + "-status"} role="status" className="-mt-1 pb-2 ps-[62px] text-xs leading-4 wrap-anywhere text-muted-foreground max-sm:ps-[54px]">
        {status}
      </p>}
    </li>
  )
}

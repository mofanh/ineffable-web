import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { Link, type LinkProps } from "react-router-dom"
import { cn } from "@/lib/utils"

type PluginCatalogRowProps = Omit<ComponentPropsWithoutRef<"li">, "title" | "children"> & {
  title: string
  description?: string
  status?: ReactNode
  version?: string
  icon: ReactNode
  link?: Pick<LinkProps, "to" | "state"> & { "data-builtin-plugin"?: string }
  disclosure?: { open: boolean; toggle: () => void; content: ReactNode }
  action?: ReactNode
}

// Row spacing and icon frame follow DeepSeek Harness PluginManagerPage.module.css (MIT).
export function PluginCatalogRow({
  title, description, status, version, icon, link, disclosure, action, className, ...rowProps
}: PluginCatalogRowProps) {
  const id = useId()
  const titleId = `${id}-title`
  const descriptionId = description ? `${id}-description` : undefined
  const statusId = status ? `${id}-status` : undefined
  const describedBy = [descriptionId, statusId].filter(Boolean).join(" ") || undefined
  const contentId = `${id}-settings`
  const head = (
    <>
      <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-[14px] border border-border/75 [&>svg]:size-[22px] max-sm:size-10">
        {icon}
      </span>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span id={titleId} className="text-sm leading-5 font-medium wrap-anywhere">{title}</span>
          {version && <span className="text-xs leading-4 text-muted-foreground">{version}</span>}
        </span>
        {description && <span id={descriptionId} className="line-clamp-2 text-[13px] leading-[18px] wrap-anywhere text-muted-foreground">{description}</span>}
      </span>
      {disclosure && <ChevronRight aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", disclosure.open && "rotate-90")} />}
    </>
  )
  const headClass = "flex min-h-14 min-w-0 flex-1 items-center gap-3.5 py-2 text-start outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:py-1"

  return (
    <li {...rowProps} className={cn(
      "-mx-2 min-w-0 rounded-xl px-2",
      (link || disclosure) && "motion-safe:transition-colors [@media(hover:hover)]:hover:bg-muted/60",
      disclosure?.open && "bg-muted/40",
      className
    )}>
      <div className="flex min-w-0 items-center gap-4">
        {link ? <Link {...link} className={headClass} aria-labelledby={titleId} aria-describedby={describedBy}>{head}</Link>
          : disclosure ? (
            <button type="button" className={headClass} aria-labelledby={titleId} aria-describedby={describedBy}
              aria-expanded={disclosure.open} aria-controls={disclosure.open ? contentId : undefined} onClick={disclosure.toggle}>
              {head}
            </button>
          ) : <div className={headClass}>{head}</div>}
        {action && <div className="flex shrink-0 items-center gap-2 sm:me-1">{action}</div>}
      </div>
      {status && <p id={statusId} role="status" className="-mt-1 pb-2 ps-[62px] text-xs leading-4 wrap-anywhere text-muted-foreground max-sm:ps-[54px]">
        {status}
      </p>}
      {disclosure?.open && (
        <div id={contentId} className="border-t border-border/70 px-2 py-3 sm:ms-[62px] sm:px-0">
          {disclosure.content}
        </div>
      )}
    </li>
  )
}

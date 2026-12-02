import * as React from "react"

import { cn } from "@/lib/utils"

export function AppListToolbar({
  search,
  filters,
  actions,
  className,
}: {
  search?: React.ReactNode
  filters?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "@container/list-toolbar border-b border-border bg-muted/20 p-4",
        className
      )}
    >
      <div className="flex min-w-0 flex-col gap-3 @min-[40rem]/list-toolbar:flex-row @min-[40rem]/list-toolbar:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-2 @min-[40rem]/list-toolbar:flex-row @min-[40rem]/list-toolbar:items-center">
          {search ? <div className="min-w-0 @min-[40rem]/list-toolbar:w-80">{search}</div> : null}
          {filters ? <div className="flex flex-wrap items-center gap-2">{filters}</div> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  )
}

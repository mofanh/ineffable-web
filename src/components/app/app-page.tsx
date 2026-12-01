import * as React from "react"

import { cn } from "@/lib/utils"

export function AppPage({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string
  description?: string
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <main data-slot="app-page" className={cn("@container/app-page min-h-full min-w-0 bg-background", className)}>
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 @min-[40rem]/app-page:px-8 @min-[40rem]/app-page:py-8">
        <PageHeader title={title} description={description} actions={actions} />
        {children}
      </div>
    </main>
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: string
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-4 @min-[40rem]/app-page:flex-row @min-[40rem]/app-page:items-start @min-[40rem]/app-page:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

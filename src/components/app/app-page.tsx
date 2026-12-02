import * as React from "react"

import { cn } from "@/lib/utils"

export const AppPageNavigationContext = React.createContext<{
  breadcrumbs?: React.ReactNode
  controls: React.ReactNode
} | null>(null)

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
  const navigation = React.useContext(AppPageNavigationContext)
  const headerRef = React.useRef<HTMLElement>(null)
  const [fitsViewport, setFitsViewport] = React.useState(false)

  React.useLayoutEffect(() => {
    const header = headerRef.current
    const scrollport = header?.closest<HTMLElement>('[data-slot="app-page-scroll"]')
    if (!header || !scrollport) return
    // Keep room for the page when descriptions or ancestor names wrap.
    const update = () => setFitsViewport(header.offsetHeight * 2 <= scrollport.clientHeight)
    const observer = new ResizeObserver(update)
    observer.observe(header)
    observer.observe(scrollport)
    update()
    return () => observer.disconnect()
  }, [])

  return (
    <header ref={headerRef} data-slot="app-page-header" className={cn(
      "space-y-2",
      navigation && "bg-background py-2",
      navigation && fitsViewport && "sticky top-0 z-10",
    )}>
      {navigation?.breadcrumbs}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-4">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere text-foreground">{title}</h1>
          {description ? (
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {navigation?.controls ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {navigation.controls}
          </div>
        ) : null}
        {actions ? (
          <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 @min-[40rem]/app-page:basis-auto">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  )
}

import * as React from "react"

import { cn } from "@/lib/utils"

export const AppPageNavigationContext = React.createContext<{
  breadcrumbs?: React.ReactNode
  controls: React.ReactNode
} | null>(null)

export function AppPage({
  title,
  description,
  breadcrumbs,
  actions,
  children,
  className,
  contentClassName,
}: {
  title: string
  description?: string
  breadcrumbs?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
  contentClassName?: string
}) {
  return (
    <main data-slot="app-page" className={cn("@container/app-page min-h-full min-w-0 bg-background", className)}>
      <div className={cn(
        "mx-auto w-full max-w-6xl space-y-6 px-4 py-6 max-md:space-y-4 max-md:pt-2 @min-[40rem]/app-page:px-8 @min-[40rem]/app-page:py-8",
        contentClassName,
      )}>
        <PageHeader title={title} description={description} breadcrumbs={breadcrumbs} actions={actions} />
        {children}
      </div>
    </main>
  )
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  actions,
}: {
  title: string
  description?: string
  breadcrumbs?: React.ReactNode
  actions?: React.ReactNode
}) {
  const navigation = React.useContext(AppPageNavigationContext)
  const hasHeaderControls = Boolean(navigation?.controls)
  const headerRef = React.useRef<HTMLElement>(null)
  const [fitsViewport, setFitsViewport] = React.useState(false)

  React.useLayoutEffect(() => {
    const header = headerRef.current
    const scrollport = header?.closest<HTMLElement>('[data-slot="app-page-scroll"]')
    if (!hasHeaderControls || !header || !scrollport) return
    // Keep room for the page when descriptions or ancestor names wrap.
    const update = () => setFitsViewport(header.offsetHeight * 2 <= scrollport.clientHeight)
    const observer = new ResizeObserver(update)
    observer.observe(header)
    observer.observe(scrollport)
    update()
    return () => observer.disconnect()
  }, [hasHeaderControls])

  return (
    <header ref={headerRef} data-slot="app-page-header" className={cn(
      "space-y-2",
      navigation && "bg-background py-2",
      hasHeaderControls && fitsViewport && "sticky top-0 z-10",
    )}>
      {breadcrumbs ?? navigation?.breadcrumbs}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-4 max-md:gap-2">
        <div className="min-w-0 flex-1 space-y-1 @max-[40rem]/app-page:contents @max-[40rem]/app-page:space-y-0">
          <h1 className="flex min-h-8 min-w-0 items-center text-xl leading-7 font-medium tracking-tight wrap-anywhere text-foreground max-md:min-h-11 @max-[40rem]/app-page:flex-[1_1_8rem]">{title}</h1>
          {description ? (
            <p className="max-w-2xl wrap-anywhere text-sm leading-6 text-muted-foreground @max-[40rem]/app-page:order-last @max-[40rem]/app-page:basis-full">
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
          <div className="flex min-w-0 max-w-full basis-full flex-wrap items-center gap-2 max-md:basis-auto @min-[40rem]/app-page:basis-auto">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  )
}

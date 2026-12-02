import * as React from "react"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type AppDialogMaxWidth = "sm" | "lg" | "xl" | "2xl" | "3xl" | "6xl"

export function AppDialog({
  open,
  title,
  description,
  children,
  footer,
  maxWidth = "xl",
  fullscreenOnMobile = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onOpenChange,
}: {
  open: boolean
  title: string
  description?: string
  children: React.ReactNode
  footer?: React.ReactNode
  maxWidth?: AppDialogMaxWidth
  fullscreenOnMobile?: boolean
  onOpenAutoFocus?: React.ComponentProps<typeof DialogPrimitive.Content>["onOpenAutoFocus"]
  onCloseAutoFocus?: React.ComponentProps<typeof DialogPrimitive.Content>["onCloseAutoFocus"]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const close = React.useRef<HTMLButtonElement>(null)

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs" />
        <DialogPrimitive.Content onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented || !fullscreenOnMobile || !window.matchMedia("(width < 48rem) and (pointer: coarse)").matches || !close.current) return
          event.preventDefault()
          close.current.focus({ preventScroll: true })
        }} onCloseAutoFocus={onCloseAutoFocus}
          className={cn(
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 bg-background fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl border border-border p-0 shadow-lg duration-100 outline-none",
            footer
              ? "grid-rows-[auto_minmax(0,1fr)_auto]"
              : "grid-rows-[auto_minmax(0,1fr)]",
            maxWidth === "sm" && "max-w-sm",
            maxWidth === "lg" && "max-w-lg",
            maxWidth === "xl" && "max-w-xl",
            maxWidth === "2xl" && "max-w-2xl",
            maxWidth === "3xl" && "max-w-3xl",
            maxWidth === "6xl" && "max-w-6xl",
            fullscreenOnMobile
              ? "md:max-h-[85dvh] max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 max-md:shadow-none max-md:data-[state=open]:zoom-in-100 max-md:data-[state=closed]:zoom-out-100"
              : "sm:max-h-[85dvh]",
          )}
        >
          <div className={cn("min-w-0 wrap-anywhere border-border border-b px-4 py-4 pr-12",
            fullscreenOnMobile ? "max-md:pr-16 md:px-5 md:pr-12" : "sm:px-5 sm:pr-12")}>
            <DialogPrimitive.Title className="text-base font-medium">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="text-muted-foreground mt-1 text-sm">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          <div data-slot="app-dialog-body" className="min-h-0 min-w-0 overscroll-contain overflow-y-auto p-4 sm:p-5">
            {children}
          </div>
          {footer}
          <DialogPrimitive.Close asChild>
            <Button
              ref={close}
              type="button"
              variant="ghost"
              size="icon-sm"
              className={cn("absolute top-4 right-4", fullscreenOnMobile && "max-md:top-2 max-md:right-2 max-md:size-11")}
            >
              <XIcon className="size-4" />
              <span className="sr-only">{t("common.close")}</span>
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export function AppDialogFooter({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      data-slot="app-dialog-footer"
      className={cn(
        "bg-background border-border flex min-h-14 shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-2",
        className
      )}
    >
      {children}
    </div>
  )
}

"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { useOverlayOpen } from "@/components/ui/overlay-presentation"

const MemoPopoverRoot = React.memo(PopoverPrimitive.Root)

function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  const overlay = useOverlayOpen(props)
  return <MemoPopoverRoot data-slot="popover" {...props} {...overlay} />
}

function PopoverTrigger(
  props: React.ComponentProps<typeof PopoverPrimitive.Trigger>
) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 bg-popover text-popover-foreground z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-lg p-1 shadow-md ring-1 duration-100 outline-none",
          className
        )}
        onCloseAutoFocus={event => {
          onCloseAutoFocus?.(event)
          const layer = event.currentTarget
          if (!(layer instanceof HTMLElement)) return
          const { activeElement, body } = layer.ownerDocument
          // The exit animation may finish after another control takes focus.
          if (activeElement && activeElement !== body && !layer.contains(activeElement)) {
            event.preventDefault()
          }
        }}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

const PopoverAnchor = PopoverPrimitive.Anchor

export { Popover, PopoverAnchor, PopoverContent, PopoverTrigger }

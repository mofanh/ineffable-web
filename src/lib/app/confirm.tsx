import * as React from "react"
import { useTranslation } from "react-i18next"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

export type ConfirmOptions = {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: "default" | "destructive"
  returnFocusTo?: HTMLElement
  returnFocusAfterConfirmTo?: HTMLElement
}

type ConfirmRequest = ConfirmOptions & {
  resolve: (confirmed: boolean) => void
}

let activeConfirm: ((request: ConfirmRequest) => void) | null = null

export function confirm(options: ConfirmOptions) {
  if (!activeConfirm) {
    return Promise.resolve(false)
  }

  return new Promise<boolean>((resolve) => {
    activeConfirm?.({ ...options, resolve })
  })
}

export function AppConfirmProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const [request, setRequest] = React.useState<ConfirmRequest | null>(null)
  const returnFocusTo = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    const open = (next: ConfirmRequest) => {
      returnFocusTo.current = next.returnFocusTo ?? null
      setRequest(next)
    }
    activeConfirm = open
    return () => {
      if (activeConfirm === open) {
        activeConfirm = null
      }
    }
  }, [])

  const close = React.useCallback(
    (confirmed: boolean) => {
      if (confirmed && request?.returnFocusAfterConfirmTo) {
        returnFocusTo.current = request.returnFocusAfterConfirmTo
      }
      request?.resolve(confirmed)
      setRequest(null)
    },
    [request]
  )

  return (
    <>
      {children}
      <AlertDialog
        open={Boolean(request)}
        onOpenChange={(open) => {
          if (!open) close(false)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={event => {
          const trigger = returnFocusTo.current
          returnFocusTo.current = null
          if (!trigger?.isConnected || !trigger.checkVisibility() || trigger.matches(":disabled")) return
          event.preventDefault()
          trigger.focus({ preventScroll: true })
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{request?.title}</AlertDialogTitle>
            {request?.description ? (
              <AlertDialogDescription>
                {request.description}
              </AlertDialogDescription>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => close(false)}>
              {request?.cancelLabel ?? t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant={request?.variant ?? "default"}
              onClick={() => close(true)}
            >
              {request?.confirmLabel ?? t("common.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

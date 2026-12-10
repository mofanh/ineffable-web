import { useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { conversationArchive, conversationMarkdown, readConversationExport, saveConversationArchive } from "./conversation-export"

export function useConversationExport({ accessToken, session, conversation, title, selectionVersion }: {
  accessToken: string | null
  session: string | null
  conversation: string | null
  title: string
  selectionVersion: number
}) {
  const { t } = useTranslation()
  const request = useRef<AbortController | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const view = `${session}/${conversation}/${selectionVersion}`
  useLayoutEffect(() => () => {
    request.current?.abort(view)
    request.current = null
  }, [view])

  async function exportConversation(mode: "markdown" | "zip") {
    if (!accessToken || !session || !conversation || request.current) return
    const controller = new AbortController()
    const scope = { accessToken, session, conversation, signal: controller.signal }
    const ownsView = () => request.current === controller && !controller.signal.aborted
    const limit = t("conversationExport.tooLarge")
    request.current = controller
    setWorking(view)
    try {
      const messages = await readConversationExport(scope, limit)
      if (!ownsView()) return
      const markdown = conversationMarkdown(title, messages, { user: t("conversationExport.user"), assistant: t("conversationExport.assistant") })
      if (mode === "markdown") {
        await copyTextToClipboard(markdown)
      } else {
        const { archive, missing } = await conversationArchive(scope, markdown, messages, limit)
        if (!ownsView()) return
        saveConversationArchive(archive, title)
        if (missing) notify.info({ title: t("conversationExport.missing", { count: missing }) })
      }
    } catch (error) {
      if (ownsView()) notify.error({ title: t("conversationExport.failed"), description: normalizeAppError(error).message })
    } finally {
      if (ownsView()) {
        request.current = null
        setWorking(null)
      }
    }
  }

  return { exportConversation, busy: working === view }
}

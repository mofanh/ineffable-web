import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { getConversation } from "@/lib/api/api-client"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { captureConversationNavigation } from "@/routes/conversation-path"
import { notify } from "@/lib/app/notifications"
import { inputLinks } from "../model/chat-input-links"
import { OpenResource } from "@/app/dsh/resource-actions"

export function ConversationReferenceMenu({ conversations, query, select }: {
  conversations: {id: string; title?: string | null}[]
  query: string
  select(id: string, title: string): void
}) {
  const { t } = useTranslation()
  const matches = conversations.filter(row => (row.title || row.id).toLowerCase().includes(query.toLowerCase())).slice(0, 16)
  return <div className="max-h-52 overflow-auto rounded-xl border bg-popover p-2">{matches.length
    ? matches.map(row => <button type="button" key={row.id} className="block w-full truncate rounded px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => select(row.id, row.title || row.id)}>{row.title || row.id}</button>)
    : <p className="px-2 text-muted-foreground">{t("workbench.empty")}</p>}</div>
}

function Reference({ id, label, open }: {id: string; label: string; open(id: string): void}) {
  const { accessToken } = useAuthSession()
  const { getConversationSelectionIdentity } = useConversationSession()
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  async function follow() {
    if (!accessToken || busy) return
    setBusy(true)
    const ownsNavigation = captureConversationNavigation()
    const before = getConversationSelectionIdentity()
    const current = () => { const now = getConversationSelectionIdentity(); return ownsNavigation() && now.sessionId === before.sessionId && now.version === before.version }
    try {
      const result = await getConversation(accessToken, id)
      if (current() && result.id === id) open(id)
    } catch { if (current()) notify.error({ title: t("workbench.unavailableConversation") }) }
    finally { setBusy(false) }
  }
  return <button data-message-link type="button" disabled={busy} onClick={() => void follow()} className="text-primary underline">{label}</button>
}
export function ConversationReferenceText({ text, open }: {text: string; open?: (id: string) => void}) {
  if (!text.includes("](conversation://") && !text.includes("](dsh-resource://")) return text
  const parts: ReactNode[] = []
  let index = 0
  for (const { from, to, text: label, target } of inputLinks(text)) {
    if (target.kind === "machine") {
      parts.push(text.slice(index, from), <OpenResource data-message-link key={from} target={target} className="text-start text-primary underline">{label}</OpenResource>)
    } else if (open) {
      parts.push(text.slice(index, from), <Reference key={from} id={target.conversation} label={label} open={open} />)
    } else continue
    index = to
  }
  return <>{parts}{text.slice(index)}</>
}

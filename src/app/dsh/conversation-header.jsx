import { lazy, Suspense, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { IconCopyOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx"
import { OrbitIcon } from "lucide-react"
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import { ConversationTitleEditor } from "@/features/chat/components/conversation-title-editor"
import { copyTextToClipboard } from "@/lib/app/clipboard"

const DshSessionList = lazy(() => import("./session-list").then(module => ({ default: module.DshSessionList })))

export function ConversationNavigation({ selectedConversationId, conversations, onSelectConversation, onRefreshConversations, onStartDirectory }) {
  return <Suspense fallback={null}><DshSessionList selected={selectedConversationId} items={conversations}
    onSelect={onSelectConversation} onRefresh={onRefreshConversations} onStartDirectory={onStartDirectory} /></Suspense>
}

export function ConversationHeading({ target, conversationId, title, agentLabel, activity, rename }) {
  if (!target || !conversationId) return null
  return createPortal(<SessionHeading key={conversationId} id={conversationId} title={title} agentLabel={agentLabel}
    activity={activity} rename={rename} />, target)
}

function SessionHeading({ id, title, agentLabel, activity, rename }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const trigger = useRef(null)
  const items = [
    ...(rename ? [{ id: "rename", label: t("chat.header.rename"), icon: <IconEditOutlineRegular size={16} /> }] : []),
    { id: "copy", label: t("chat.header.copyConversationId"), icon: <IconCopyOutlineRegular size={16} /> },
  ]
  return <>
    <div className="conversation-heading-group">
      <h1 className="conversation-heading" title={title}>{title}</h1>
      {agentLabel && <span className="conversation-agent-label" title={agentLabel} data-conversation-agent>
        <OrbitIcon size={13} aria-hidden="true" />
        <span>{agentLabel}</span>
      </span>}
    </div>
    {activity}
    <div className="shrink-0" onKeyDownCapture={event => {
      if (!open || event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return
      // The shared menu uses Tab to commit a choice. Here Tab traverses past the action trigger.
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }}>
      <Menu open={open} portal autoFocus align="end" onClose={() => setOpen(false)} items={items}
        onSelect={action => {
          setOpen(false)
          if (action === "rename") setRenaming(true)
          else if (action === "copy") void copyTextToClipboard(id)
        }} anchor={<button ref={trigger} type="button" className="conversation-header-action"
          aria-label={t("chat.header.actions")} title={t("chat.header.actions")} aria-haspopup="menu"
          aria-expanded={open} onClick={() => setOpen(!open)}>
          <IconEllipsisOutlineRegular size={16} />
        </button>} />
    </div>
    {renaming && rename && <ConversationTitleEditor title={title} onDismiss={() => setRenaming(false)}
      onSave={next => rename(id, next)} onCloseAutoFocus={event => {
        if (!trigger.current) return
        event.preventDefault()
        trigger.current.focus()
      }} />}
  </>
}

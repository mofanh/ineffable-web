import { lazy, Suspense, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { IconCopyOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx"
import { ArchiveIcon, ChevronRight, OrbitIcon } from "lucide-react"
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import { ConversationTitleEditor } from "@/features/chat/components/conversation-title-editor"
import { copyTextToClipboard } from "@/lib/app/clipboard"

const DshSessionList = lazy(() => import("./session-list").then(module => ({ default: module.DshSessionList })))

export function ConversationNavigation({ selectedConversationId, conversations, onSelectConversation, onStartDirectory }) {
  return <Suspense fallback={null}><DshSessionList selected={selectedConversationId} items={conversations}
    onSelect={onSelectConversation} onStartDirectory={onStartDirectory} /></Suspense>
}

export function ConversationHeading({ target, conversationId, title, parentConversation, agentLabel, activity, rename, exportConversation, exporting }) {
  if (!target || !conversationId) return null
  return createPortal(<SessionHeading key={conversationId} id={conversationId} title={title} parentConversation={parentConversation} agentLabel={agentLabel}
    activity={activity} rename={rename} exportConversation={exportConversation} exporting={exporting} />, target)
}

function SessionHeading({ id, title, parentConversation, agentLabel, activity, rename, exportConversation, exporting }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const trigger = useRef(null)
  const items = [
    ...(rename ? [{ id: "rename", label: t("chat.header.rename"), icon: <IconEditOutlineRegular size={16} /> }] : []),
    { id: "copy", label: t("chat.header.copyConversationId"), icon: <IconCopyOutlineRegular size={16} /> },
    ...(exportConversation ? [
      { id: "markdown", label: t("conversationExport.markdown"), icon: <IconCopyOutlineRegular size={16} />, disabled: exporting },
      { id: "zip", label: t("conversationExport.zip"), icon: <ArchiveIcon size={16} />, disabled: exporting },
    ] : []),
  ]
  return <>
    <div className="conversation-heading-group" data-subagent-heading={parentConversation ? "" : undefined}>
      {parentConversation && <div className="conversation-parent-link">
        <button type="button" onClick={parentConversation.open} aria-label={t("sessionPanel.returnToParent")}>
          {parentConversation.title || t("sessionPanel.parentConversation")}
        </button>
        <ChevronRight size={13} aria-hidden="true" />
      </div>}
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
          else if (action === "markdown" || action === "zip") void exportConversation?.(action)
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

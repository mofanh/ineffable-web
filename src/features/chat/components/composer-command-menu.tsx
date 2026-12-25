import { useLayoutEffect } from "react"
import { useTranslation } from "react-i18next"
import type { LucideIcon } from "lucide-react"

import { MenuSurface } from "@/app/dsh/document-primitives.js"
import { PopoverContent } from "@/components/ui/popover"

const commandGroups = ["add", "commands", "skills"] as const

export type ComposerCommand = {
  id: string
  group: typeof commandGroups[number]
  icon: LucideIcon
  label: string
  description?: string
  run?: (fromSlash: boolean) => boolean | void
}

export function composerCommandOptionId(menuId: string, id: string) {
  return `${menuId}-${encodeURIComponent(id)}`
}

export function ComposerCommandMenu({ id, commands, activeId, loading, textarea, onHighlight, onSelect }: {
  id: string
  commands: readonly ComposerCommand[]
  activeId?: string
  loading: boolean
  textarea: React.RefObject<HTMLElement | null>
  onHighlight: (id: string) => void
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()

  useLayoutEffect(() => {
    if (activeId) document.getElementById(composerCommandOptionId(id, activeId))?.scrollIntoView({ block: "nearest" })
  }, [activeId, id])

  return <PopoverContent
    className="chat-command-position"
    side="top"
    align="start"
    sideOffset={4}
    collisionPadding={12}
    avoidCollisions={false}
    role="presentation"
    onOpenAutoFocus={event => event.preventDefault()}
    onCloseAutoFocus={event => event.preventDefault()}
    onInteractOutside={event => { if (event.target instanceof Node && textarea.current?.contains(event.target)) event.preventDefault() }}
  >
    <MenuSurface className="chat-composer-commands">
      <div id={id} className="chat-command-viewport" role="listbox" aria-label={t("chat.composer.commands")}>
        {commands.length === 0 ? <p className="chat-command-status" role="status">
          {t(loading ? "chat.composer.commandsLoading" : "chat.composer.commandsEmpty")}
        </p> : commandGroups.map(group => {
          const rows = commands.filter(command => command.group === group)
          if (!rows.length) return null
          return <div className="chat-command-group" role="group" aria-labelledby={`${id}-${group}`} key={group}>
            <div className="chat-command-heading" id={`${id}-${group}`}>{t(`chat.composer.commandGroup.${group}`)}</div>
            {rows.map(({ id: commandId, icon: Icon, label, run, description }) => <button
              key={commandId}
              type="button"
              tabIndex={-1}
              role="option"
              id={composerCommandOptionId(id, commandId)}
              aria-label={label}
              aria-description={run ? description : t("chat.composer.commandUnavailable")}
              aria-selected={commandId === activeId}
              aria-disabled={!run}
              title={description}
              onMouseDown={event => event.preventDefault()}
              onPointerMove={event => { if (run && event.pointerType === "mouse" && commandId !== activeId) onHighlight(commandId) }}
              onClick={() => onSelect(commandId)}
            >
              <Icon className="chat-command-icon" aria-hidden />
              <span className="chat-command-title">{label}</span>
              {group !== "skills" && <span className="chat-command-alias">/{commandId}</span>}
              {!run ? <span className="chat-command-unavailable">{t("chat.composer.commandUnavailable")}</span> :
                description && <span className="chat-command-description">{description}</span>}
            </button>)}
          </div>
        })}
      </div>
    </MenuSurface>
  </PopoverContent>
}

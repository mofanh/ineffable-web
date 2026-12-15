import * as React from "react"
import { Link } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { ChevronDownIcon, WorkflowIcon, SlidersHorizontalIcon } from "lucide-react"

import type { AgentIterationMode } from "@/lib/api/api-client"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { DelegationAvailability, type DelegationScope } from "./delegation-availability"
import { CapabilityExposurePicker } from "./capability-exposure-picker"

export type ComposerRunSettingsHandle = { open: () => void }

type ComposerRunSettingsProps = React.ComponentProps<typeof CapabilityExposurePicker> & {
  ref?: React.Ref<ComposerRunSettingsHandle>
  pluginHint?: "readOnlyDraft" | "needMachine"
  delegationScope?: DelegationScope
  agentIterationRequested: boolean
  agentIterationMode?: AgentIterationMode
  isAgentIterationLoading: boolean
  agentIterationUnavailableReason?: string | null
  onAgentIterationChange: (requested: boolean) => void
  conversationPermissions?: React.ReactNode
}

export function ComposerRunSettings({
  ref,
  pluginHint,
  delegationScope,
  onCatalogOpenChange,
  agentIterationRequested,
  agentIterationMode,
  isAgentIterationLoading,
  agentIterationUnavailableReason,
  onAgentIterationChange,
  conversationPermissions,
  ...capabilityProps
}: ComposerRunSettingsProps) {
  const { t } = useTranslation()
  const mode = capabilityProps.capabilityExposureSelection?.mode
  const summary = mode && capabilityProps.capabilityExposureDraftStatus !== "error"
    ? t(`chat.composer.capabilityMode.${mode}`) : undefined
  const label = t("chat.composer.runSettings")
  const [open, setOpen] = React.useState(false)
  const showSettings = (value: boolean) => {
    setOpen(value)
    if (delegationScope || !value) onCatalogOpenChange?.(value)
  }
  React.useImperativeHandle(ref, () => ({ open: () => showSettings(true) }))

  return (
    <Popover open={open} onOpenChange={showSettings}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm"
          className="chat-composer-choice size-8 shrink-0 gap-1 px-0 @[480px]/chat-composer:w-auto @[480px]/chat-composer:px-2"
          aria-label={label} aria-description={summary} title={summary ? `${label} · ${summary}` : label}>
          <SlidersHorizontalIcon className="size-4" />
          <span className="hidden @[480px]/chat-composer:inline">{summary ?? label}</span>
          <ChevronDownIcon className={`hidden size-3 opacity-65 motion-safe:transition-transform @[480px]/chat-composer:block ${open ? "rotate-180" : ""}`} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label={label}
        className="max-h-(--radix-popover-content-available-height) w-64 max-w-[calc(100vw-1.5rem)] space-y-0.5 overflow-y-auto rounded-xl p-1.5"
      >
        {open && conversationPermissions}
        <CapabilityExposurePicker {...capabilityProps} menuLabel={t("chat.composer.tools")}
          onCatalogOpenChange={delegationScope ? undefined : onCatalogOpenChange}
          className="chat-run-option" />
        <label className="chat-run-option" title={t("chat.composer.nodeIterationHint")}>
          <WorkflowIcon aria-hidden="true" />
          <span>{t("chat.composer.nodeIteration")}</span>
          {agentIterationRequested && !isAgentIterationLoading && agentIterationMode &&
            <span className="ms-auto truncate text-xs text-muted-foreground">{t(`chat.composer.iterationMode.${agentIterationMode}`)}</span>}
          <Switch className="ms-auto" size="sm" checked={agentIterationRequested} disabled={isAgentIterationLoading}
            aria-description={t("chat.composer.nodeIterationHint")} onCheckedChange={onAgentIterationChange} />
        </label>
        {agentIterationRequested && !isAgentIterationLoading && agentIterationMode === "disabled" && agentIterationUnavailableReason &&
          <p role="status" className="px-2.5 pb-1 text-xs text-muted-foreground">{t("chat.composer.iterationUnavailable")}</p>}
        {open && pluginHint && <p className="border-t px-2.5 py-1.5 text-xs leading-5 text-muted-foreground">
          {t(pluginHint === "readOnlyDraft" ? "pluginHub.readOnlyDraft" : "pluginHub.needMachine")} <Link to="/plugins" className="text-primary hover:underline">
            {t("delegationPlugins.manage")}
          </Link>
        </p>}
        {open && !pluginHint && delegationScope && <DelegationAvailability scope={delegationScope}
          catalog={capabilityProps.capabilityCatalog} status={capabilityProps.capabilityCatalogStatus} />}
      </PopoverContent>
    </Popover>
  )
}

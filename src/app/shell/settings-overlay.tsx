import { lazy, Suspense, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react"
import { Dialog } from "radix-ui"
import { ArrowUpRightIcon, CableIcon, DatabaseIcon, GitBranchIcon, SettingsIcon, ShieldIcon, UserIcon, XIcon } from "lucide-react"
import { useTheme } from "next-themes"
import { Link, useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { DataState } from "@/components/app/data-state"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeLanguage } from "@/lib/i18n/i18n"
import type { ServiceScope } from "@/features/models/api/model-services"
import { NewConversationPermission } from "./new-conversation-permission"
import "./settings-overlay.css"

export type SettingsSection = "general" | ServiceScope

const ModelServiceManager = lazy(() => import("@/features/models/model-service-manager").then(module => ({
  default: module.ModelServiceManager,
})))

export function SettingsOverlay({ open, section, onSectionChange, onClose, onCloseAutoFocus }: {
  open: boolean
  section: SettingsSection
  onSectionChange: (section: SettingsSection) => void
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const { t } = useTranslation()
  const { currentUser } = useAuthSession()
  const { pathname, search, hash } = useLocation()
  const [providerBusy, setProviderBusy] = useState(false)
  const headingId = useId()
  const options = useRef<HTMLElement>(null)
  const isAdmin = currentUser?.role === "admin"
  const activeSection = section === "platform" && !isAdmin ? "personal" : section
  const requestedModelId = activeSection === "platform" && pathname === "/settings"
    ? new URLSearchParams(search).get("model")
    : null
  useLayoutEffect(() => {
    if (open && options.current) options.current.scrollTop = 0
  }, [open, activeSection])
  const links = [
    { to: "/account", label: t("shell.routes.account"), icon: UserIcon },
    { to: "/channels", label: t("channels.navigation"), icon: CableIcon },
    { to: "/agent-nodes", label: t("nodeManagement.navigation"), icon: GitBranchIcon },
    ...(isAdmin ? [
      { to: "/system/plans", label: t("shell.routes.planManagement"), icon: ShieldIcon },
      { to: "/system/users", label: t("shell.routes.userManagement"), icon: ShieldIcon },
    ] : []),
  ]

  function followLink(event: MouseEvent<HTMLAnchorElement>) {
    if (providerBusy) {
      event.preventDefault()
    } else if (
      event.currentTarget.pathname === pathname && event.currentTarget.search === search && event.currentTarget.hash === hash &&
      !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
    ) {
      event.preventDefault()
      onClose()
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!next && !providerBusy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="settings-overlay-mask" />
        <Dialog.Content data-slot="settings-overlay" className="settings-overlay-panel" aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
          <Dialog.Title className="settings-overlay-title">{t("interaction.settings")}</Dialog.Title>
          <header className="settings-overlay-header">
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" className="max-md:size-11" aria-label={t("common.close")} disabled={providerBusy}><XIcon /></Button>
            </Dialog.Close>
          </header>
          <nav aria-label={t("interaction.settings")} className="settings-overlay-nav">
            <button type="button" aria-current={activeSection === "general" ? "page" : undefined} className="settings-overlay-cell" disabled={providerBusy} onClick={() => onSectionChange("general")}>
              <SettingsIcon /><span>{t("interaction.general")}</span>
            </button>
            <button type="button" aria-current={activeSection !== "general" ? "page" : undefined} className="settings-overlay-cell" disabled={providerBusy} onClick={() => { if (activeSection === "general") onSectionChange("personal") }}>
              <DatabaseIcon /><span>{t("modelServices.title")}</span>
            </button>
            {links.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} title={label} className="settings-overlay-cell" aria-disabled={providerBusy || undefined} tabIndex={providerBusy ? -1 : undefined} onClick={followLink}>
                <Icon /><span>{label}</span><ArrowUpRightIcon aria-hidden="true" className="ml-auto text-muted-foreground" />
              </Link>
            ))}
          </nav>
          <section ref={options} aria-labelledby={headingId} className="settings-overlay-options">
            {activeSection === "general" ? (
              <>
                <h2 id={headingId} className="settings-overlay-section-title">{t("interaction.general")}</h2>
                <GeneralPreferences />
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id={headingId} className="settings-overlay-section-title">{t("modelServices.title")}</h2>
                  {activeSection === "personal" && pathname !== "/models" && (
                    <Button asChild variant="ghost" className="text-muted-foreground">
                      <Link to="/models" aria-disabled={providerBusy || undefined} tabIndex={providerBusy ? -1 : undefined} onClick={followLink}>
                        {t("shell.routes.models")}<ArrowUpRightIcon aria-hidden="true" />
                      </Link>
                    </Button>
                  )}
                  {activeSection === "platform" && pathname !== "/system/model-usage" && (
                    <Button asChild variant="ghost" className="text-muted-foreground">
                      <Link to="/system/model-usage" aria-disabled={providerBusy || undefined} tabIndex={providerBusy ? -1 : undefined} onClick={followLink}>
                        {t("modelServices.usage")}<ArrowUpRightIcon aria-hidden="true" />
                      </Link>
                    </Button>
                  )}
                </div>
                {isAdmin && (
                  <div role="group" aria-label={t("modelServices.scope")} className="my-3 inline-flex gap-1 rounded-xl bg-muted p-1">
                    {(["personal", "platform"] as const).map(scope => (
                      <Button
                        key={scope}
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="aria-pressed:bg-background aria-pressed:shadow-xs"
                        aria-pressed={scope === activeSection}
                        disabled={providerBusy}
                        onClick={() => onSectionChange(scope)}
                      >
                        {t(`modelServices.${scope}`)}
                      </Button>
                    ))}
                  </div>
                )}
                <p className="mb-5 mt-1 text-sm leading-6 text-muted-foreground">
                  {t(activeSection === "personal" ? "modelServices.personalHint" : "modelServices.platformHint")}
                </p>
                <Suspense fallback={<DataState state="loading">{null}</DataState>}>
                  <ModelServiceManager scope={activeSection} requestedModelId={requestedModelId} onBusyChange={setProviderBusy} />
                </Suspense>
              </>
            )}
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function GeneralPreferences() {
  const { t, i18n } = useTranslation()
  const { theme, setTheme } = useTheme()
  const themeId = useId()
  const languageId = useId()
  return (
    <div className="mt-5 divide-y overflow-hidden rounded-2xl border bg-card">
      <div className="settings-overlay-preference">
        <label htmlFor={themeId}>{t("theme.appearance")}</label>
        <Select value={theme ?? "system"} onValueChange={setTheme}>
          <SelectTrigger id={themeId} className="min-w-36 max-md:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
          <SelectContent>{["light", "dark", "system"].map(value => <SelectItem key={value} value={value}>{t(`theme.${value}`)}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="settings-overlay-preference">
        <label htmlFor={languageId}>{t("language.label")}</label>
        <Select value={normalizeLanguage(i18n.resolvedLanguage || i18n.language)} onValueChange={value => void i18n.changeLanguage(value)}>
          <SelectTrigger id={languageId} className="min-w-36 max-md:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="zh-CN">{t("language.chinese")}</SelectItem><SelectItem value="en-US">{t("language.english")}</SelectItem></SelectContent>
        </Select>
      </div>
      <NewConversationPermission />
    </div>
  )
}

import { type Ref, useCallback, useImperativeHandle, useState } from "react"
import { useTranslation } from "react-i18next"
import { CircleAlertIcon, LoaderCircleIcon, LockKeyholeIcon, RotateCcwIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import type { SandboxPermissionOverride } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useActivePageRefresh } from "@/lib/app/page-activity"
import { notify } from "@/lib/app/notifications"
import { confirmFullAccess, useSandboxPermissions } from "@/lib/app/sandbox-tool-permissions"
import { useActionScope } from "@/lib/app/use-action-scope"
import { invalidateApiResourceCache, useApiResource } from "@/lib/app/use-api-resource"
import { i18n } from "@/lib/i18n/i18n"

type Permissions = {
  revision: number
  read_only: boolean
  sandbox_environment_id: string | null
  full_access: boolean | null
}

function checked(value: Permissions) {
  const followsDefault = value?.sandbox_environment_id === null && value.full_access === null
  const specific = typeof value?.sandbox_environment_id === "string" && !!value.sandbox_environment_id &&
    typeof value.full_access === "boolean" && !value.read_only
  if ((!followsDefault && !specific) || typeof value.read_only !== "boolean" ||
      !Number.isSafeInteger(value.revision) || value.revision < 0) {
    throw new Error(i18n.t("toolPermissions.unconfirmed"))
  }
  return value
}

export function ConversationPermissionSetting({
  ref, conversation, environment, machine, draftReadOnly, draftPermission, disabled, onChange, onSaving,
  draftLoading, draftError, onRetryDefault,
}: {
  ref: Ref<{ open(): boolean }>
  conversation: string | null
  environment: string
  machine?: string
  draftReadOnly: boolean
  draftPermission?: SandboxPermissionOverride
  draftLoading?: boolean
  draftError?: { message: string } | null
  onRetryDefault?(): void
  disabled: boolean
  onChange(readOnly: boolean, permission?: SandboxPermissionOverride): void
  onSaving(saving: boolean): void
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { getConversationSelectionIdentity } = useConversationSession()
  const [open, setOpen] = useState(false)
  const capture = useActionScope(JSON.stringify([currentSessionId, conversation, environment, !!machine]))
  const path = `/gateway/v1/conversations/${encodeURIComponent(conversation ?? "")}/tool-permissions`
  const cacheKey = ["conversation-tool-permissions", currentSessionId, conversation]
  const permissions = useApiResource({
    enabled: !!accessToken && !!conversation,
    cacheKey,
    staleTime: 0,
    load: useCallback(async () => checked(await requestApiJson<Permissions>(path, {
      accessToken, expectedSessionId: currentSessionId ?? undefined,
    })), [path, accessToken, currentSessionId]),
  })
  useActivePageRefresh(async () => { await permissions.reload() }, { enabled: !!accessToken && !!conversation })
  const defaults = useSandboxPermissions(accessToken ?? "", currentSessionId, !!machine)
  const personal = defaults.data?.find(item => item.environment_id === environment)
  const readOnly = conversation ? permissions.data?.read_only : draftReadOnly
  const preference = conversation ? permissions.data : draftPermission
  const override = personal && preference?.sandbox_environment_id === environment ? preference.full_access : null
  const full = override ?? personal?.full_access ?? false
  const error = draftError ?? permissions.error ?? defaults.error
  const loading = draftLoading || readOnly === undefined || (!!machine && !defaults.data)
  const value = error || loading ? "" : readOnly ? "read_only" : full ? "full" : "standard"
  const locked = disabled || !value
  useImperativeHandle(ref, () => ({
    open() {
      if (locked) return false
      setOpen(true)
      return true
    },
  }))

  async function change(next: string) {
    if (!currentSessionId || locked || (next === "full" && !personal)) return
    const owner = getConversationSelectionIdentity()
    const ownsPage = capture()
    const ownsSession = captureAuthSession(accessToken, currentSessionId)
    const current = () => ownsSession() && ownsPage() && getConversationSelectionIdentity().version === owner.version
    if (!current()) return
    if (next === "full" || (next === "default" && personal?.full_access && value !== "full")) {
      if (!machine || !await confirmFullAccess(machine, "conversation") || !current()) return
    }

    const onlyRead = next === "read_only"
    const permission = personal && (next === "full" || next === "standard")
      ? { sandbox_environment_id: environment, full_access: next === "full" } : undefined
    if (!conversation) {
      onChange(onlyRead, permission)
      return
    }
    if (!permissions.data) return
    const request = {
      revision: permissions.data.revision, read_only: onlyRead,
      sandbox_environment_id: permission?.sandbox_environment_id ?? null,
      full_access: permission?.full_access ?? null,
    }
    onSaving(true)
    try {
      const updated = checked(await requestApiJson<Permissions>(path, {
        method: "PUT", accessToken, expectedSessionId: currentSessionId, body: request,
      }))
      if (updated.revision <= request.revision || updated.read_only !== request.read_only ||
          updated.sandbox_environment_id !== request.sandbox_environment_id || updated.full_access !== request.full_access) {
        throw new Error(t("toolPermissions.unconfirmed"))
      }
      if (current()) {
        permissions.setData(snapshot => snapshot && snapshot.revision > updated.revision ? snapshot : updated)
        onChange(onlyRead, permission)
      } else if (ownsSession()) invalidateApiResourceCache(cacheKey, true)
    } catch (caught) {
      if (ownsSession()) invalidateApiResourceCache(cacheKey, true)
      if (current()) notify.error({ title: t("common.operationFailed"), description: normalizeAppError(caught).message })
    } finally {
      onSaving(false)
    }
  }

  const hint = t(!personal ? "toolPermissions.restrictedHint" : "toolPermissions.hint")
  const status = value === "full" ? t("toolPermissions.full") : value === "read_only" ? t("toolPermissions.readOnly")
    : value === "standard" ? t("toolPermissions.standard") : t(error ? "toolPermissions.unavailable" : "common.loading")
  const Icon = error ? CircleAlertIcon : loading ? LoaderCircleIcon : value === "full" ? ShieldAlertIcon
    : value === "read_only" ? LockKeyholeIcon : ShieldCheckIcon
  return <div className="flex min-w-0 items-center gap-1">
    <Select open={open && !locked} onOpenChange={setOpen} value={value} onValueChange={next => void change(next)} disabled={locked}>
      <SelectTrigger className="chat-composer-choice gap-1 border-0 bg-transparent px-2 dark:bg-transparent"
        size="sm" data-permission={value} aria-label={t("toolPermissions.label")} aria-description={`${status} · ${hint}`} title={`${status} · ${hint}`}>
        <Icon className="size-4" aria-hidden="true" />
        <SelectValue placeholder={status} />
      </SelectTrigger>
      <SelectContent position="popper" side="top" align="start" collisionPadding={10}>
        <SelectItem value="read_only">{t("toolPermissions.readOnly")}</SelectItem>
        <SelectItem value="standard">{t("toolPermissions.standard")}</SelectItem>
        <SelectItem value="full" disabled={!personal}>{t("toolPermissions.full")}</SelectItem>
        {personal && (readOnly || override !== null) && <>
          <SelectSeparator />
          <SelectItem value="default">{t("toolPermissions.follow", {
            mode: t(personal.full_access ? "toolPermissions.full" : "toolPermissions.standard"),
          })}</SelectItem>
        </>}
      </SelectContent>
    </Select>
    {error && <Button size="sm" type="button" variant="ghost" className="chat-permission-retry text-destructive"
      aria-label={`${t("toolPermissions.unavailable")} · ${t("common.retry")}`} title={error.message} onClick={() => {
      if (draftError) onRetryDefault?.()
      if (permissions.error) void permissions.reload()
      if (defaults.error) void defaults.reload()
    }}><RotateCcwIcon className="size-4" aria-hidden /><span>{t("common.retry")}</span></Button>}
  </div>
}

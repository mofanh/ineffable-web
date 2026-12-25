import { useTranslation } from "react-i18next"
import { FormField, Notice } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import type { AutomationRuntimeConfig } from "@/lib/api/api-client"
import type { ChannelConnection, ConnectionDraft } from "./api"
import type { ChannelAdapter } from "./adapters"

// Older disabled connections may have no runtime configuration. Keep their
// model blank until the owner chooses one explicitly.
export function runtimeDraft(config: Partial<AutomationRuntimeConfig> | null): AutomationRuntimeConfig {
  return {
    model_profile_id: config?.model_profile_id ?? "",
    workspace_id: config?.workspace_id ?? null,
    sandbox: config?.sandbox ?? null,
    capability_exposure: config?.capability_exposure ?? { mode: "smart" },
  }
}

export function validCredentials(draft: ConnectionDraft, adapter: ChannelAdapter, stream: boolean, editing: boolean) {
  if (!draft.account_id.trim()) return false
  if (adapter.transport === "onebot_v11") return true
  const keys = stream ? [] : adapter.fields
  if (editing && !draft.client_secret && !keys.some(field => draft[field])) return true
  return Boolean(draft.client_secret?.trim()) && keys.every(key => draft[key]?.trim())
}

export function ConnectionFields({ adapter, draft, editing, stream, setDraft, credentialsOnly = false }: {
  credentialsOnly?: boolean
  adapter: ChannelAdapter
  draft: ConnectionDraft
  editing: ChannelConnection | null
  stream: boolean
  setDraft: (value: ConnectionDraft) => void
}) {
  const { t } = useTranslation()
  const socket = adapter.transport === "onebot_v11"
  const feishu = adapter.transport === "lark"
  const keys = stream ? [] : adapter.fields
  return <>
    <FormField label={t(socket ? "channels.socketAccount" : "channels.account")}><FormControl><Input inputMode={feishu ? "text" : "numeric"}
      value={draft.account_id} disabled={!!editing} onChange={e => setDraft({ ...draft, account_id: e.target.value })} /></FormControl></FormField>
    {!socket && <FormField label={t("channels.secret")}><FormControl><Input type="password" autoComplete="new-password"
      value={draft.client_secret ?? ""} placeholder={editing ? t("channels.secretKeep") : ""}
      onChange={e => setDraft({ ...draft, client_secret: e.target.value })} /></FormControl></FormField>}
    {keys.length > 0 && editing && <Notice>{t("packages.rotateHint")}</Notice>}
    {keys.map(key => <FormField key={key} label={t(key === "encrypt_key" ? "packages.encryptKey" : "packages.verificationToken")}>
      <FormControl><Input name={key} type="password" autoComplete="new-password" value={draft[key] ?? ""}
        placeholder={editing ? t("channels.secretKeep") : ""} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></FormControl>
    </FormField>)}
    {!credentialsOnly && <>
      {!socket && <Notice>{t("packages.privateHint")}</Notice>}
      <FormField label={t(socket ? "channels.socketPrivate" : "channels.private")}><FormControl><Textarea value={draft.allowed_private_ids.join("\n")}
        onChange={e => {
          const ids = e.target.value.split(/[,，\s]+/)
          setDraft({ ...draft, allowed_private_ids: ids,
            notification_sources: editing?.owner_external_id && ids.includes(editing.owner_external_id) ? draft.notification_sources : [] })
        }} /></FormControl></FormField>
      {editing?.owner_external_id && !draft.allowed_private_ids.includes(editing.owner_external_id) &&
        <Button type="button" variant="outline" size="sm" onClick={() => {
          const owner = editing.owner_external_id
          if (owner) setDraft({ ...draft, allowed_private_ids: socket ? [...draft.allowed_private_ids, owner] : [owner] })
        }}>{t("packages.allowOwner")}</Button>}
      <FormField label={t(socket ? "channels.socketGroups" : feishu ? "packages.feishuGroups" : "channels.groups")}><FormControl>
        <Textarea value={draft.allowed_group_ids.join("\n")} onChange={e => setDraft({ ...draft, allowed_group_ids: e.target.value.split(/[,，\s]+/) })} />
      </FormControl></FormField>
    </>}
  </>
}

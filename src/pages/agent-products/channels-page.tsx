import { FormControl } from "@/components/app/form"
import * as React from "react"
import { ChannelDeliverySummary } from "@/features/channels/delivery-summary"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router-dom"
import { usePackageHost } from "@/features/plugins/packages/host"
import { Plus, RefreshCw } from "lucide-react"
import { AppPage, AppDialog, AppDialogFooter, FormField, ToggleField, Notice, ErrorState, EmptyState, StatusBadge } from "@/components/app"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { RuntimeConfigurationFields } from "@/features/chat/components/runtime-configuration-fields"
import { listConnections, createConnection, updateConnection, bindOwner, unbindOwner, type OwnerBinding, deleteConnection, connectionDetails, webhookUrl, type ChannelConnection, type ConnectionDraft, type IssuedConnection, type ConnectionDetails } from "@/features/channels/api"
import { getConversationPreferences, type AutomationRuntimeConfig } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { AppError } from "@/lib/app/api-errors"
import { normalizeChannelError, channelSaveOutcomeUncertain } from "@/features/channels/errors"
import { confirm } from "@/lib/app/confirm"

export function ChannelsPage() {
  const { accessToken, currentSessionId } = useAuthSession()
  const [params] = useSearchParams()
  const host = usePackageHost()
  const adapters = new Map<string, Adapter>()
  for (const { installation, module } of host?.active ?? []) {
    const { manifest, revision } = installation
    if (module && manifest.permissions.includes("channels.adapter")) {
      adapters.set(manifest.id, { revision, name: module.view.title, fields: module.view.connection?.fields ?? [] })
    }
  }
  // Replacing an adapter closes all editors, binding codes and callback dialogs
  // that were created against the previous version.
  const selected = params.get("adapter") ?? ""
  const key = JSON.stringify([currentSessionId, selected, Array.from(adapters)])
  return accessToken && currentSessionId ? <Connections key={key} token={accessToken} session={currentSessionId}
    adapters={adapters} selected={selected} /> : null
}

type Adapter = { revision: string; name: string; fields: ("encrypt_key" | "verification_token")[] }

function Connections({ token, session, adapters, selected }: {
  token: string
  session: string
  adapters: Map<string, Adapter>
  selected: string
}) {
  const { t, i18n } = useTranslation()
  const [, setParams] = useSearchParams()
  const createProtocol = selected || "qqbot"
  const selectedAdapter = adapters.get(createProtocol)
  const available = (protocol: string) => protocol === "qqbot" || adapters.has(protocol)
  const manageable = (row: ChannelConnection) => row.protocol === "qqbot" ||
    (row.adapter_active && Boolean(row.package_revision) && row.package_revision === adapters.get(row.protocol)?.revision)
  const createLabel = selectedAdapter ? t("packages.connect", { platform: selectedAdapter.name }) : t("channels.create")
  const { selectConversation, refreshConversations, getConversationSelectionIdentity } = useConversationSession()
  const mounted = React.useRef(true)
  React.useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const resource = useApiResource({
    cacheKey: ["owned-channels", session], staleTime: 0,
    load: React.useCallback(() => listConnections(token, session), [token, session]),
    errorMessage: t("channels.error"),
  })
  const [draft, setDraft] = React.useState<ConnectionDraft | null>(null)
  // Keep the exact row that populated the form. A background refresh must
  // never lend a newer authorization version to the older draft.
  const [editing, setEditing] = React.useState<ChannelConnection | null>(null)
  const [issued, setIssued] = React.useState<IssuedConnection | null>(null)
  const [detail, setDetail] = React.useState<{ connection: ChannelConnection; value: ConnectionDetails } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [uncertain, setUncertain] = React.useState(false)
  const [binding, setBinding] = React.useState<OwnerBinding | null>(null)
  const rows = resource.data?.filter(row => row.protocol !== "onebot_v11" && (!selected || selected === row.protocol))
  const connection = resource.data?.find(row => row.id === editing?.id)
  const protocol = editing?.protocol ?? createProtocol
  const adapter = adapters.get(protocol)
  const needsKeys = adapter && adapter.fields.length > 0
  const updateKeys = !editing || draft?.client_secret || adapter?.fields.some(field => draft?.[field])
  const missingKeys = needsKeys && updateKeys && (!draft?.client_secret || adapter.fields.some(field => !draft?.[field]))
  React.useEffect(() => {
    if (!binding) return
    const timeout = window.setTimeout(() => setBinding(null), binding.expires_in_seconds * 1000)
    return () => window.clearTimeout(timeout)
  }, [binding])
  const [error, setError] = React.useState<AppError | null>(null)
  const changed = Boolean(editing && (error?.status === 409 ||
    connection?.credential_version !== editing.credential_version || connection?.package_revision !== editing.package_revision))
  const generation = React.useRef(0)
  async function startCreate() {
    const request = ++generation.current
    setBusy(true); setError(null); setUncertain(false)
    try {
      const { defaults_json: defaults } = await getConversationPreferences(token)
      if (!mounted.current || request !== generation.current) return
      const runtime: AutomationRuntimeConfig = {
        model_profile_id: defaults.model_profile_id ?? "",
        workspace_id: defaults.workspace_id ?? null,
        sandbox: defaults.sandbox ?? null,
        capability_exposure: defaults.capability_exposure ?? { mode: "smart" },
      }
      setEditing(null)
      setDraft({ client_secret: "", display_name: "", account_id: "", allowed_private_ids: [], allowed_group_ids: [], enabled: false, runtime_config: runtime })
    } catch (e) {
      if (mounted.current && request === generation.current) setError(normalizeChannelError(e))
    } finally { if (mounted.current && request === generation.current) setBusy(false) }
  }
  function edit(connection: ChannelConnection) {
    generation.current += 1; setError(null); setUncertain(false); setEditing(connection)
    setDraft({ display_name: connection.display_name, account_id: connection.account_id, enabled: connection.enabled, allowed_private_ids: connection.allowed_private_ids, allowed_group_ids: connection.allowed_group_ids, runtime_config: connection.runtime_config_json })
  }
  async function save() {
    if (!draft || busy || uncertain || changed || (editing && !connection) || !available(protocol) || (connection && !manageable(connection))) return
    const request = generation.current
    setBusy(true); setError(null)
    try {
      const payload = { ...draft, package_revision: adapter?.revision, client_secret: draft.client_secret || undefined,
        encrypt_key: draft.encrypt_key || undefined, verification_token: draft.verification_token || undefined, allowed_private_ids: draft.allowed_private_ids.filter(Boolean), allowed_group_ids: draft.allowed_group_ids.filter(Boolean) }
      if (editing) await updateConnection(token, session, editing, payload)
      else {
        const result = await createConnection(token, session, payload, protocol)
        if (mounted.current && request === generation.current) setIssued(result)
      }
      if (!mounted.current || request !== generation.current) return
      setDraft(null); void resource.reload()
    } catch (e) {
      if (!mounted.current || request !== generation.current) return
      // An unacknowledged create or update must be inspected before resubmission.
      const failure = normalizeChannelError(e)
      setUncertain(channelSaveOutcomeUncertain(failure.status)); setError(failure)
      if (editing && failure.status === 409) void resource.reload()
    } finally { if (mounted.current && request === generation.current) setBusy(false) }
  }
  async function action(row: ChannelConnection, kind: "bind" | "unbind" | "delete" | "details") {
    if (busy) return
    const request = ++generation.current
    const owns = () => mounted.current && request === generation.current
    setBusy(true)
    setError(null)
    try {
      if (kind === "delete" || kind === "unbind") {
        const label = t(kind === "delete" ? "channels.delete" : "packages.unbind")
        const accepted = await confirm({ title: label, description: t(kind === "delete" ? "channels.deleteHint" : "packages.unbindHint"),
          confirmLabel: label, variant: "destructive" })
        if (!accepted || !owns()) return
        if (kind === "delete") await deleteConnection(token, session, row.id)
        else await unbindOwner(token, session, row.id)
        if (owns()) void resource.reload()
      } else if (kind === "bind") {
        const result = await bindOwner(token, session, row.id, adapters.get(row.protocol)?.revision)
        if (owns()) setBinding(result)
      } else {
        const value = await connectionDetails(token, session, row.id)
        if (owns()) setDetail({ connection: row, value })
      }
    } catch (e) {
      if (owns()) setError(normalizeChannelError(e))
    } finally { if (owns()) setBusy(false) }
  }
  async function openConversation(id: string) {
    const request = ++generation.current
    const selection = getConversationSelectionIdentity()
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return mounted.current && request === generation.current && current.sessionId === selection.sessionId && current.version === selection.version
    }
    try { await refreshConversations() } catch (e) {
      if (ownsSelection()) setError(normalizeChannelError(e))
      return
    }
    if (!ownsSelection()) return
    selectConversation(id)
    window.dispatchEvent(new Event("ineffable:right-sidebar:open"))
    setDetail(null)
  }
  return <AppPage title={t("channels.title")} description={t(adapters.size || selected ? "packages.botHint" : "channels.description")} actions={<>
    <Button variant="ghost" size="toolbar" className="max-md:w-11 max-md:p-0" aria-label={t("channels.refresh")}
      disabled={busy || resource.isRefreshing} onClick={() => void resource.reload()}>
      <RefreshCw className={resource.isRefreshing ? "motion-safe:animate-spin" : undefined} />
      <span className="max-md:sr-only">{t("channels.refresh")}</span>
    </Button>
    {available(createProtocol) && <Button className="max-md:h-11" disabled={busy} data-channel-create={createProtocol}
      onClick={() => void startCreate()}><Plus className="max-md:hidden" />{createLabel}</Button>}
  </>}>
    {(adapters.size > 0 || selected) && <select className="h-9 w-full max-w-xs rounded-lg border border-input bg-background px-2 text-sm max-md:h-11"
      value={selected} aria-label={t("packages.adapter")} onChange={event => setParams(event.target.value ? { adapter: event.target.value } : {})}>
      <option value="">{t("packages.all")}</option>
      <option value="qqbot">{t("packages.native")}</option>
      {Array.from(adapters).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}
      {selected && !available(selected) && <option value={selected}>{selected}</option>}
    </select>}
    {!available(createProtocol) && <Notice tone="warning">{t("packages.adapterMissing")}</Notice>}
    <ErrorState error={resource.error} onRetry={resource.reload} />
    {!draft && <ErrorState error={error} />}
    {!rows ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      : !rows.length ? <EmptyState title={t("channels.empty")} />
        : <div className="space-y-3">{rows.map(row => <div key={row.id} data-channel={row.id} className="space-y-3 rounded-xl border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm leading-5 font-medium wrap-anywhere">{row.display_name}</p>
              <p className="text-[13px] leading-[18px] wrap-anywhere text-muted-foreground">
                {row.protocol === "qqbot" ? t("packages.native") : adapters.get(row.protocol)?.name || row.protocol} · {row.account_id}
              </p>
            </div>
            <StatusBadge status={row.enabled ? "active" : "disabled"} label={t(row.enabled ? "channels.enabled" : "channels.disabled")} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs wrap-anywhere text-muted-foreground">
            <span>{t(row.webhook_verified_at ? "channels.verified" : "channels.unverified")}</span>
            <span>{t("channels.lastReceived", { time: row.last_received_at ? new Date(row.last_received_at).toLocaleString(i18n.language) : t("channels.neverReceived") })}</span>
            <span>{t("channels.scope", { private: row.allowed_private_ids.length, groups: row.allowed_group_ids.length })}</span>
          </div>
          {!manageable(row) && <Notice tone="warning">{t("packages.adapterMissing")}</Notice>}
          <p className="text-sm wrap-anywhere">{row.owner_external_id ? t("packages.owner", { owner: row.owner_external_id }) : t("packages.unbound")}</p>
          <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11">
            <Button size="sm" variant="outline" disabled={busy || !manageable(row)} onClick={() => edit(row)}>{t("channels.edit")}</Button>
            {row.owner_external_id
              ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action(row, "unbind")}>{t("packages.unbind")}</Button>
              : <Button size="sm" variant="outline" disabled={busy || !manageable(row)} data-channel-bind
                  onClick={() => void action(row, "bind")}>{t("packages.bind")}</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action(row, "details")}>{t("channels.details")}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action(row, "delete")}>{t("channels.delete")}</Button>
          </div>
        </div>)}</div>}
    <AppDialog open={binding !== null} title={t("packages.bind")} description={t("packages.afterBind")}
      onOpenChange={open => { if (!open) setBinding(null) }} footer={<AppDialogFooter>
        <Button onClick={() => { setBinding(null); void resource.reload() }}>{t("channels.refresh")}</Button>
      </AppDialogFooter>}>
      {binding && <div className="space-y-3">
        <p className="text-sm">{t("packages.binding", { seconds: binding.expires_in_seconds })}</p>
        <code className="block rounded-lg bg-muted p-3 text-sm wrap-anywhere">{"/bind " + binding.code}</code>
      </div>}
    </AppDialog>
    <AppDialog open={draft !== null} title={editing ? t("channels.edit") : createLabel} description={t("channels.configHint")}
      onOpenChange={open => { if (!open && !busy) { generation.current += 1; setDraft(null); setError(null) } }}
      footer={<AppDialogFooter>
        <Button disabled={busy || uncertain || changed || !draft?.runtime_config.model_profile_id || !draft?.account_id || !draft?.display_name ||
          (!editing && !draft?.client_secret) || Boolean(missingKeys) || (!!editing && (!connection || !manageable(connection)))}
          onClick={() => void save()}>{t("channels.save")}</Button>
      </AppDialogFooter>}>
      {draft && <div className="space-y-5">
        <fieldset disabled={busy || uncertain || changed} className="space-y-4">
          <FormField label={t("channels.name")}><FormControl><Input value={draft.display_name} maxLength={80}
            onChange={e => setDraft({ ...draft, display_name: e.target.value })} /></FormControl></FormField>
          <FormField label={t("channels.account")}><FormControl><Input inputMode={needsKeys ? "text" : "numeric"}
            value={draft.account_id} disabled={!!editing} onChange={e => setDraft({ ...draft, account_id: e.target.value })} /></FormControl></FormField>
          <FormField label={t("channels.secret")}><FormControl><Input type="password" autoComplete="new-password"
            value={draft.client_secret ?? ""} placeholder={editing ? t("channels.secretKeep") : ""}
            onChange={e => setDraft({ ...draft, client_secret: e.target.value })} /></FormControl></FormField>
          {needsKeys && editing && <Notice>{t("packages.rotateHint")}</Notice>}
          {adapter?.fields.map(key => <FormField key={key} label={t(key === "encrypt_key" ? "packages.encryptKey" : "packages.verificationToken")}>
            <FormControl><Input name={key} type="password" autoComplete="new-password" value={draft[key] ?? ""}
              placeholder={editing ? t("channels.secretKeep") : ""} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></FormControl>
          </FormField>)}
          <Notice>{t("packages.privateHint")}</Notice>
          <FormField label={t("channels.private")}><FormControl><Textarea value={draft.allowed_private_ids.join("\n")}
            onChange={e => setDraft({ ...draft, allowed_private_ids: e.target.value.split(/[,，\s]+/) })} /></FormControl></FormField>
          {connection?.owner_external_id && <Button type="button" variant="outline" size="sm"
            onClick={() => setDraft({ ...draft, allowed_private_ids: [connection.owner_external_id!] })}>{t("packages.allowOwner")}</Button>}
          <FormField label={t(needsKeys ? "packages.feishuGroups" : "channels.groups")}><FormControl>
            <Textarea value={draft.allowed_group_ids.join("\n")} onChange={e => setDraft({ ...draft, allowed_group_ids: e.target.value.split(/[,，\s]+/) })} />
          </FormControl></FormField>
          <RuntimeConfigurationFields accessToken={token} conversationId="" value={draft.runtime_config}
            onChange={runtime_config => setDraft({ ...draft, runtime_config })} title={t("channels.runtime")} description={t("channels.configHint")} />
          {editing ? <>
            {!connection?.owner_external_id && <Notice tone="warning">{t("packages.unbound")}</Notice>}
            <ToggleField label={t("channels.enable")} checked={draft.enabled} disabled={!draft.enabled && !connection?.owner_external_id}
              onCheckedChange={enabled => setDraft({ ...draft, enabled })} />
          </> : <Notice>{t("packages.botHint")}</Notice>}
        </fieldset>
        <ErrorState error={changed ? t("channels.revisionChanged") : error} />
        {uncertain && <Notice tone="warning">{t("channels.uncertain")}</Notice>}
      </div>}
    </AppDialog>
    <AppDialog open={issued !== null} title={t("channels.credentials")} description={t("packages.platformHint")}
      onOpenChange={open => { if (!open) setIssued(null) }}>
      {issued && <div className="space-y-4">
        <FormField label={t("channels.endpoint")}><FormControl><Textarea readOnly value={webhookUrl(issued.connection)} /></FormControl></FormField>
        <Notice>{t("packages.botHint")}</Notice>
      </div>}
    </AppDialog>
    <AppDialog open={detail !== null} title={detail?.connection.display_name ?? t("channels.details")} description={t("packages.deliveryHint")}
      onOpenChange={open => { if (!open) { generation.current += 1; setDetail(null) } }}>
      {detail && <div className="space-y-4">
        <Notice>{t("packages.privateHint")}</Notice>
        {detail.value.contacts?.map(contact => <div key={contact.chat_type + ":" + contact.external_chat_id} className="space-y-2 rounded-lg border p-3">
          <p className="text-xs break-all">{t(contact.chat_type === "group" ? "channels.groupChat" : "channels.privateChat")} · {contact.external_chat_id}</p>
          <Button size="sm" variant="outline" disabled={busy || !manageable(detail.connection) ||
            (contact.chat_type !== "group" && contact.external_chat_id !== detail.connection.owner_external_id)} onClick={() => {
              const c = detail.connection
              const field = contact.chat_type === "group" ? "allowed_group_ids" : "allowed_private_ids"
              edit(c)
              setDraft(d => d ? { ...d, [field]: [...new Set([...c[field], contact.external_chat_id])] } : d)
              setDetail(null)
            }}>{t("channels.allowContact")}</Button>
        </div>)}
        <FormField label={t("channels.endpoint")}><FormControl><Textarea readOnly value={webhookUrl(detail.connection)} /></FormControl></FormField>
        <ChannelDeliverySummary deliveries={detail.value.deliveries} platform={detail.connection.protocol === "qqbot" ? undefined : detail.connection.protocol} />
        {detail.value.chats.length === 0 ? <EmptyState title={t("channels.noChats")} /> : detail.value.chats.map(chat =>
          <Button key={chat.conversation_id} variant="outline" className="w-full justify-start" onClick={() => void openConversation(chat.conversation_id)
            .catch(e => { if (mounted.current) setError(normalizeChannelError(e)) })}>
            {t(chat.chat_type === "group" ? "channels.groupChat" : "channels.privateChat")} · {chat.external_chat_id}
          </Button>)}
      </div>}
    </AppDialog>
  </AppPage>
}

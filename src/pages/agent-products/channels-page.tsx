import { FormControl } from "@/components/app/form"
import * as React from "react"
import { ChannelDeliverySummary } from "@/features/channels/delivery-summary"
import { useTranslation } from "react-i18next"
import { Link, useSearchParams } from "react-router-dom"
import { detailPath } from "@/features/plugins/packages/api"
import { NotificationSettings } from "@/features/channels/notification-settings"
import { PrivateChatGuide } from "@/features/channels/private-chat-guide"
import { canBindOwner, botPlatforms, imPackage, feishuPackage, isSocket, isStream, isWebhook, matchesAdapter, isTransportId, qqPackage, supportsAdapter, supportsScan, type ChannelAdapter } from "@/features/channels/adapters"
import { AddBotDialog } from "@/features/channels/add-bot-dialog"
import { BotSetupDialog } from "@/features/channels/bot-setup-dialog"
import { BotMachineStatus } from "@/features/channels/bot-machine-status"
import { ConnectionCard, type ChannelAction } from "@/features/channels/connection-card"
import { ConnectionEndpoint, IssuedDialog } from "@/features/channels/connection-endpoint"
import { usePackageHost } from "@/features/plugins/packages/host"
import { Plus, RefreshCw } from "lucide-react"
import { AppPage, AppDialog, AppDialogFooter, FormField, ToggleField, Notice, ErrorState, EmptyState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConnectionFields, runtimeDraft, validCredentials } from "@/features/channels/connection-fields"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { RuntimeConfigurationFields } from "@/features/chat/components/runtime-configuration-fields"
import { listConnections, createConnection, updateConnection, bindOwner, unbindOwner, type OwnerBinding, deleteConnection, connectionDetails, rotateConnection, type ChannelConnection, type ConnectionDraft, type IssuedConnection, type ConnectionDetails } from "@/features/channels/api"
import { modelChoiceLabel } from "@/features/models/api/model-services"
import { OwnerChatHistory, OwnerChatStatus } from "@/features/channels/owner-chat-status"
import { getConversationPreferences, listModelProfiles } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { AppError } from "@/lib/app/api-errors"
import { normalizeChannelError, channelSaveOutcomeUncertain } from "@/features/channels/errors"
import { confirm } from "@/lib/app/confirm"

export function ChannelsPage() {
  const { accessToken, currentSessionId } = useAuthSession()
  const [params] = useSearchParams()
  const { t } = useTranslation()
  const host = usePackageHost()
  // Keep uncertain rotations per connection, even across platform filters or package refreshes.
  const [rotations, setRotations] = React.useState(() => new Set<string>())
  const rotationKey = (id: string) => JSON.stringify([currentSessionId, id])
  function markRotation(id: string, pending: boolean) {
    const key = rotationKey(id)
    setRotations(previous => {
      const next = new Set(previous)
      if (pending) next.add(key)
      else next.delete(key)
      return next
    })
  }
  const adapters = new Map<string, ChannelAdapter>()
  const im = host?.active.find(item => item.installation.manifest.id === imPackage &&
    item.installation.manifest.permissions.includes("channels.manage"))
  for (const { installation, module } of host?.active ?? []) {
    const { manifest, revision } = installation
    const transport = manifest.channel?.transport
    if (botPlatforms.includes(manifest.id) && !im?.module) continue
    if (module && revision && manifest.permissions.includes("channels.adapter") && supportsAdapter(manifest.id, transport)) {
      adapters.set(manifest.id, { revision, transport, platformSetup: supportsScan(manifest.id, manifest.publisher), name: manifest.id === qqPackage ? t("channels.qq") : module.view.title,
        fields: transport === "onebot_v11" ? [] : manifest.id === feishuPackage
          ? ["encrypt_key", "verification_token"] : module.view.connection?.fields ?? [] })
    }
  }
  // Replacing an adapter closes all editors, binding codes and callback dialogs
  // that were created against the previous version.
  const requested = params.get("adapter") ?? ""
  const selected = isTransportId(requested) ? "" : requested
  const key = JSON.stringify([currentSessionId, selected, im?.installation.revision, Array.from(adapters)])
  return accessToken && currentSessionId ? <Connections key={key} token={accessToken} session={currentSessionId}
    adapters={adapters} selected={selected} rotationUnknown={id => rotations.has(rotationKey(id))} markRotation={markRotation} /> : null
}

function Connections({ token, session, adapters, selected, rotationUnknown, markRotation }: {
  token: string
  session: string
  adapters: Map<string, ChannelAdapter>
  selected: string
  rotationUnknown: (id: string) => boolean
  markRotation: (id: string, pending: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const host = usePackageHost()
  const [params, setParams] = useSearchParams()
  const selectedAdapter = adapters.get(selected)
  const manageable = (row: ChannelConnection) => matchesAdapter(row, adapters.get(row.protocol)) && !rotationUnknown(row.id)
  const createLabel = selectedAdapter ? t("packages.connect", { platform: selectedAdapter.name }) : ""
  const { selectConversation, refreshConversations, getConversationSelectionIdentity } = useConversationSession()
  const mounted = React.useRef(true)
  React.useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const resource = useApiResource({
    cacheKey: ["owned-channels", session], staleTime: 0,
    load: React.useCallback(() => listConnections(token, session), [token, session]),
    errorMessage: t("channels.error"),
  })
  const modelCatalog = useApiResource({
    cacheKey: ["chat-model-profiles", session, token],
    load: React.useCallback(() => listModelProfiles(token), [token]),
  })
  const models = new Map(modelCatalog.data?.profiles.map(profile => [profile.id, modelChoiceLabel(profile)]))
  function replyModel(row: ChannelConnection) {
    const profile = row.runtime_config_json?.model_profile_id
    if (!profile) return t("chat.composer.noModelSelected")
    return models.get(profile) ?? t(modelCatalog.data ? "interaction.unavailableModel" : "chat.composer.modelUnconfirmed")
  }
  const [draft, setDraft] = React.useState<ConnectionDraft | null>(null)
  // Keep the exact row that populated the form. A background refresh must
  // never lend a newer authorization version to the older draft.
  const [editing, setEditing] = React.useState<ChannelConnection | null>(null)
  const [issued, setIssued] = React.useState<IssuedConnection | null>(null)
  const [detail, setDetail] = React.useState<{ connection: ChannelConnection; value: ConnectionDetails } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [uncertain, setUncertain] = React.useState(false)
  const [binding, setBinding] = React.useState<(OwnerBinding & { socket: boolean }) | null>(null)
  const rows = resource.data?.filter(row => !selected || selected === row.protocol)
  const connection = resource.data?.find(row => row.id === editing?.id)
  const protocol = editing?.protocol ?? selected
  const adapter = adapters.get(protocol)
  const socket = adapter?.transport === "onebot_v11"
  const stream = !!editing && isStream(editing)
  // Private replies use a separate opt-in from the inbound connection mode.
  const canStreamReplies = editing?.protocol === qqPackage && adapter?.platformSetup &&
    typeof editing.qq_stream_replies === "boolean" && !!editing.owner_external_id &&
    draft?.allowed_private_ids.includes(editing.owner_external_id) && !draft.client_secret
  const [adding, setAdding] = React.useState(false)
  const [newConnection, setNewConnection] = React.useState<{ id: string; version: number; token: string; offerBinding: boolean }>()
  const setupId = params.get("setup")
  const watching = !busy && !draft && !adding && !setupId && !detail && !resource.error &&
    rows?.some(row => row.adapter_active && (row.enabled || row.connected || !!binding))
  const { reload: reloadList } = resource
  React.useEffect(() => {
    if (!watching) return
    const refresh = () => { if (!document.hidden) void reloadList() }
    const timer = window.setInterval(refresh, 10000)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [watching, reloadList])
  const setup = resource.data?.find(row => row.id === setupId && botPlatforms.includes(row.protocol) && manageable(row))
  const createdHere = !!setup && newConnection?.id === setup.id && newConnection.version === setup.credential_version
  function showSetup(row: ChannelConnection) {
    setAdding(false)
    setParams({ ...(selected ? { adapter: selected } : {}), setup: row.id }, { replace: true })
  }
  function closeSetup(stay = false) {
    setAdding(false)
    setNewConnection(undefined)
    const filter = !stay && selected && setup ? setup.protocol : selected
    if (params.has("add") || params.has("setup")) setParams(filter ? { adapter: filter } : {}, { replace: true })
  }
  function created({ connection: row, token: secret }: IssuedConnection) {
    resource.setData(current => [row, ...(current ?? []).filter(previous => previous.id !== row.id)])
    setNewConnection({ id: row.id, version: row.credential_version, token: isSocket(row) ? secret : "", offerBinding: true })
    showSetup(row)
    void resource.reload()
  }
  React.useEffect(() => {
    if (!binding) return
    const timeout = window.setTimeout(() => setBinding(null), binding.expires_in_seconds * 1000)
    return () => window.clearTimeout(timeout)
  }, [binding])
  const [error, setError] = React.useState<AppError | null>(null)
  const changed = Boolean(editing && (error?.status === 409 ||
    !connection || !manageable(connection) || connection.protocol !== editing.protocol ||
    connection.credential_version !== editing.credential_version || connection.package_revision !== editing.package_revision))
  const generation = React.useRef(0)
  async function startCreate() {
    if (busy || !selectedAdapter) return
    const request = ++generation.current
    setBusy(true); setError(null); setUncertain(false)
    try {
      const { defaults_json: defaults } = await getConversationPreferences(token)
      if (!mounted.current || request !== generation.current) return
      setEditing(null)
      setDraft({ client_secret: "", display_name: "", account_id: "", allowed_private_ids: [], allowed_group_ids: [], notification_sources: [], enabled: false, runtime_config: runtimeDraft(defaults) })
    } catch (e) {
      if (mounted.current && request === generation.current) setError(normalizeChannelError(e))
    } finally { if (mounted.current && request === generation.current) setBusy(false) }
  }
  function edit(connection: ChannelConnection) {
    if (busy || !manageable(connection)) return
    generation.current += 1; setError(null); setUncertain(false); setEditing(connection)
    setDraft({ display_name: connection.display_name, account_id: connection.account_id, enabled: connection.enabled, allowed_private_ids: connection.allowed_private_ids, allowed_group_ids: connection.allowed_group_ids, notification_sources: connection.notification_sources ?? [], runtime_config: runtimeDraft(connection.runtime_config_json) })
  }
  async function save() {
    if (!draft || !adapter || busy || uncertain || changed || (editing && !manageable(editing))) return
    const request = generation.current
    setBusy(true); setError(null)
    try {
      const payload = { ...draft, client_secret: draft.client_secret || undefined,
        qq_stream_replies: canStreamReplies ? draft.qq_stream_replies : undefined,
        encrypt_key: draft.encrypt_key || undefined, verification_token: draft.verification_token || undefined, allowed_private_ids: draft.allowed_private_ids.filter(Boolean), allowed_group_ids: draft.allowed_group_ids.filter(Boolean) }
      if (editing) await updateConnection(token, session, editing, payload)
      else {
        const result = await createConnection(token, session, payload, protocol, adapter.revision)
        if (mounted.current && request === generation.current) {
          if (result.connection.protocol !== protocol || !matchesAdapter(result.connection, adapter) || (socket && !result.token)) {
            setUncertain(true)
            void resource.reload()
            return
          }
          setIssued(result)
        }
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
  async function checkRotation(id: string) {
    if (busy) return
    const request = ++generation.current
    setBusy(true)
    const fresh = await resource.reload()
    if (!mounted.current || request !== generation.current) return
    if (fresh) markRotation(id, false)
    setBusy(false)
  }
  async function action(row: ChannelConnection, kind: ChannelAction) {
    if (busy || !row.package_revision) return
    const adapter = adapters.get(row.protocol)
    if (kind === "toggle") {
      if (!manageable(row)) return
      if (!row.enabled && (!row.runtime_config_json?.model_profile_id ||
        (!row.allowed_private_ids.length && !row.allowed_group_ids.length) ||
        (!isSocket(row) && !row.owner_external_id) || (isWebhook(row) && !row.webhook_verified_at))) {
        showSetup(row)
        return
      }
    }
    if (kind === "bind" && (!manageable(row) || !canBindOwner(row))) return
    if (kind === "rotate" && (!manageable(row) || !isSocket(row))) return
    const request = ++generation.current
    const owns = () => mounted.current && request === generation.current
    setBusy(true)
    setError(null)
    try {
      if (kind === "toggle") {
        if (row.enabled) {
          const accepted = await confirm({ title: t("bots.disableTitle", { name: row.display_name }),
            description: t("bots.disableHint"), confirmLabel: t("bots.disable") })
          if (!owns() || !accepted) return
        }
        const next = await updateConnection(token, session, row, {
          account_id: row.account_id, display_name: row.display_name, enabled: !row.enabled,
          allowed_private_ids: row.allowed_private_ids, allowed_group_ids: row.allowed_group_ids,
          notification_sources: [], runtime_config: runtimeDraft(row.runtime_config_json),
        })
        if (!owns()) return
        if (next.id === row.id && next.protocol === row.protocol && matchesAdapter(next, adapter)) {
          resource.setData(current => (current ?? []).map(item =>
            item.id === row.id && item.credential_version < next.credential_version ? next : item))
        }
        void resource.reload()
      } else if (kind === "delete" || kind === "unbind" || kind === "rotate") {
        const key = kind === "unbind" ? "packages.unbind" : `channels.${kind}`
        const label = t(key)
        const accepted = await confirm({ title: label, description: t(key + "Hint"),
          confirmLabel: label, variant: "destructive" })
        if (!accepted || !owns()) return
        if (kind === "rotate") {
          const result = await rotateConnection(token, session, row)
          if (!owns()) return
          if (result.connection.id === row.id && result.connection.protocol === row.protocol &&
              result.connection.credential_version > row.credential_version && matchesAdapter(result.connection, adapter) && result.token) {
            setIssued(result)
          } else markRotation(row.id, true)
        } else if (kind === "delete") await deleteConnection(token, session, row.id)
        else await unbindOwner(token, session, row.id)
        if (owns()) void resource.reload()
      } else if (kind === "bind") {
        if (!adapter) return
        const result = await bindOwner(token, session, row.id, adapter.revision)
        if (owns()) setBinding({ ...result, socket: isSocket(row) })
      } else {
        const value = await connectionDetails(token, session, row.id)
        if (owns()) setDetail({ connection: row, value })
      }
    } catch (e) {
      if (!owns()) return
      const failure = normalizeChannelError(e)
      if (kind === "rotate" && channelSaveOutcomeUncertain(failure.status)) markRotation(row.id, true)
      else setError(failure)
      if (failure.status === 409 || kind === "toggle") void resource.reload()
    } finally { if (owns()) setBusy(false) }
  }
  async function openConversation(id: string) {
    const request = ++generation.current
    const selection = getConversationSelectionIdentity()
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return mounted.current && request === generation.current && current.sessionId === selection.sessionId && current.version === selection.version
    }
    try { await refreshConversations({ preserveSelection: true }) } catch (e) {
      if (ownsSelection()) setError(normalizeChannelError(e))
      return
    }
    if (!ownsSelection()) return
    selectConversation(id)
    window.dispatchEvent(new Event("ineffable:right-sidebar:open"))
    setDetail(null)
  }
  // A newly loaded adapter changes the editor identity. Wait for the
  // relevant modules before offering controls that would immediately unmount.
  const loading = !host?.catalog.data || host.active.some(item => item.module === undefined &&
    item.installation.manifest.permissions.some(permission => permission === "channels.adapter" || permission === "channels.manage"))
  return <AppPage title={t("channels.title")} description={t("bots.private")} actions={<>
    <Button variant="ghost" size="toolbar" className="max-md:w-11 max-md:p-0" aria-label={t("channels.refresh")}
      disabled={busy || resource.isRefreshing} onClick={() => { void resource.reload(); void host?.catalog.reload() }}>
      <RefreshCw className={resource.isRefreshing ? "motion-safe:animate-spin" : undefined} />
      <span className="max-md:sr-only">{t("channels.refresh")}</span>
    </Button>
    <Button className="max-md:h-11" disabled={busy || loading || !!host?.catalog.error}
      data-channel-create={selectedAdapter ? selected : undefined} data-add-bot
      onClick={() => {
        if (selectedAdapter && !botPlatforms.includes(selected)) void startCreate()
        else {
          if (setupId) closeSetup()
          setAdding(true)
        }
      }}><Plus className="max-md:hidden" />{createLabel || t("bots.add")}</Button>
  </>}>
    {(adapters.size > 0 || selected) && <select className="h-9 w-full max-w-xs rounded-lg border border-input bg-background px-2 text-sm max-md:h-11"
      value={selected} disabled={busy} aria-label={t("packages.adapter")} onChange={event => setParams(event.target.value ? { adapter: event.target.value } : {})}>
      <option value="">{t("packages.all")}</option>
      {Array.from(adapters).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}
      {selected && !selectedAdapter && <option value={selected} disabled>{t("channels.unavailable")}</option>}
    </select>}
    <ErrorState error={host?.catalog.error} onRetry={host?.catalog.reload} />
    {!loading && selected && !selectedAdapter && !rows?.length && <Notice tone="warning">
      {t("packages.adapterMissing")} <Link className="underline" to={detailPath(selected)}>{t("channels.viewPlugin")}</Link>
    </Notice>}
    {!loading && !selected && !adapters.size && !rows?.length &&
      <Button asChild variant="outline"><Link to="/plugins">{t("channels.browsePlugins")}</Link></Button>}
    <ErrorState error={resource.error} onRetry={resource.reload} />
    <ErrorState error={modelCatalog.error} onRetry={modelCatalog.reload} />
    {!draft && <ErrorState error={error} />}
    {loading || !rows ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      : !rows.length ? <EmptyState title={t("channels.empty")} />
        : <div className="space-y-3">{rows.map(row => <ConnectionCard key={row.id} row={row} model={replyModel(row)} adapter={adapters.get(row.protocol)}
          busy={busy} rotationUnknown={rotationUnknown(row.id)} onCheck={() => void checkRotation(row.id)} packageLink={detailPath}
          onSetup={() => showSetup(row)} onEdit={() => edit(row)} onAction={kind => void action(row, kind)} />)}</div>}
    {!loading && (adding || params.get("add") === "1") && !setupId && <AddBotDialog
      session={{ accessToken: token, expectedSessionId: session }} selected={selected} adapters={adapters}
      close={() => closeSetup()} created={created} refresh={() => void resource.reload()} />}
    {!loading && setupId && !setup && rows && !resource.isRefreshing && <Notice tone="warning">
      {t("channels.unavailable")} <Button size="sm" variant="ghost" onClick={() => closeSetup()}>{t("bots.toList")}</Button>
    </Notice>}
    {setup && <BotSetupDialog key={JSON.stringify([setup.id, setup.credential_version])} row={setup}
      platformSetup={!!adapters.get(setup.protocol)?.platformSetup}
      session={{ accessToken: token, expectedSessionId: session }} refresh={resource.reload} error={resource.error}
      autoBind={createdHere && newConnection?.offerBinding === true}
      bindingRequested={() => setNewConnection(current => current && { ...current, offerBinding: false })}
      createdHere={createdHere} model={replyModel(setup)} token={createdHere ? newConnection?.token : undefined}
      close={() => closeSetup()} edit={() => { closeSetup(true); edit(setup) }} />}
    <AppDialog open={binding !== null} title={t("packages.bind")} description={t(binding?.socket ? "channels.socketAfterBind" : "packages.afterBind")}
      onOpenChange={open => { if (!open) setBinding(null) }} footer={<AppDialogFooter>
        <Button onClick={() => { setBinding(null); void resource.reload() }}>{t("channels.refresh")}</Button>
      </AppDialogFooter>}>
      {binding && <div className="space-y-3">
        <p className="text-sm">{t("packages.binding", { seconds: binding.expires_in_seconds })}</p>
        <code className="block rounded-lg bg-muted p-3 text-sm wrap-anywhere">{"/bind " + binding.code}</code>
      </div>}
    </AppDialog>
    <AppDialog open={draft !== null} title={editing ? t("channels.edit") : createLabel} description={t(socket || stream ? "channels.socketConfigHint" : "channels.configHint")}
      onOpenChange={open => { if (!open && !busy) { generation.current += 1; setDraft(null); setError(null) } }}
      footer={<AppDialogFooter>
        <Button disabled={busy || uncertain || changed || !draft?.runtime_config.model_profile_id || !draft?.account_id || !draft?.display_name ||
          !adapter || !validCredentials(draft, adapter, stream, !!editing) || (!!editing && (!connection || !manageable(connection)))}
          onClick={() => void save()}>{t("channels.save")}</Button>
      </AppDialogFooter>}>
      {draft && <div className="space-y-5">
        <fieldset disabled={busy || uncertain || changed} className="space-y-4">
          <FormField label={t("channels.name")}><FormControl><Input value={draft.display_name} maxLength={80}
            onChange={e => setDraft({ ...draft, display_name: e.target.value })} /></FormControl></FormField>
          <RuntimeConfigurationFields allowSandboxRequirement accessToken={token} conversationId="" value={draft.runtime_config}
            onChange={runtime_config => setDraft({ ...draft, runtime_config })} title={t("channels.runtime")} description={t(socket || stream ? "channels.socketConfigHint" : "channels.configHint")} />
          {adapter && (editing && botPlatforms.includes(editing.protocol)
            ? <details className="space-y-4" open={draft.allowed_private_ids !== editing.allowed_private_ids ||
                draft.allowed_group_ids !== editing.allowed_group_ids}>
                <summary className="cursor-pointer py-2 text-sm font-medium">{t("bots.accessSettings")}</summary>
                <ConnectionFields adapter={adapter} draft={draft} editing={editing} stream={stream} setDraft={setDraft} />
              </details>
            : <ConnectionFields adapter={adapter} draft={draft} editing={editing} stream={stream} setDraft={setDraft} />)}
          {editing ? <>
            {isWebhook(editing) && !connection?.webhook_verified_at && <Notice tone="warning">{t("channels.checkCallback")}</Notice>}
            {!socket && !connection?.owner_external_id && <Notice tone="warning">{t("packages.unbound")}</Notice>}
            <ToggleField label={t("channels.enable")} checked={draft.enabled} disabled={!socket && !draft.enabled && (!connection?.owner_external_id || (!stream && !connection.webhook_verified_at))}
              onCheckedChange={enabled => setDraft({ ...draft, enabled, notification_sources: enabled ? draft.notification_sources : [] })} />
            {canStreamReplies && <div className="space-y-1.5">
              <ToggleField label={t("channels.qqStreamReplies")} checked={draft.qq_stream_replies ?? editing.qq_stream_replies ?? false}
                onCheckedChange={qq_stream_replies => setDraft({ ...draft, qq_stream_replies })} />
              <p className="text-xs leading-relaxed text-muted-foreground">{t("channels.qqStreamHint")}</p>
            </div>}
            {editing.owner_external_id && <NotificationSettings enabled={draft.enabled}
              allowed={draft.allowed_private_ids.includes(editing.owner_external_id)} value={draft.notification_sources}
              onChange={notification_sources => setDraft({ ...draft, notification_sources })} />}
          </> : <Notice>{t(socket ? "channels.socketHint" : "packages.botHint")}</Notice>}
        </fieldset>
        <ErrorState error={changed ? t("channels.revisionChanged") : error} />
        {uncertain && <Notice tone="warning">{t("channels.uncertain")}</Notice>}
      </div>}
    </AppDialog>
    {issued && <IssuedDialog issued={issued} close={() => setIssued(null)} />}
    <AppDialog open={detail !== null} title={detail?.connection.display_name ?? t("channels.details")} description={t("packages.deliveryHint")}
      onOpenChange={open => { if (!open) { generation.current += 1; setDetail(null) } }}>
      {detail && <div className="space-y-4">
        {detail.value.sandbox_availability && <BotMachineStatus row={detail.value} />}
        <OwnerChatStatus chat={detail.value.last_chat} />
        <OwnerChatHistory details={detail.value} />
        {!isSocket(detail.connection) && <Notice>{t("packages.privateHint")}</Notice>}
        {detail.value.contacts?.filter(contact =>
          !(contact.chat_type === "group" ? detail.connection.allowed_group_ids : detail.connection.allowed_private_ids).includes(contact.external_chat_id) &&
          (contact.chat_type === "group" || isSocket(detail.connection) || contact.external_chat_id === detail.connection.owner_external_id)
        ).map(contact => <div key={contact.chat_type + ":" + contact.external_chat_id} className="space-y-2 rounded-lg border p-3">
          <p className="text-xs break-all">{t(contact.chat_type === "group" ? "channels.groupChat" : "channels.privateChat")} · {contact.external_chat_id}</p>
          <Button size="sm" variant="outline" disabled={busy || !manageable(detail.connection)} onClick={() => {
              const c = detail.connection
              const field = contact.chat_type === "group" ? "allowed_group_ids" : "allowed_private_ids"
              edit(c)
              setDraft(d => d ? { ...d, [field]: [...new Set([...c[field], contact.external_chat_id])] } : d)
              setDetail(null)
            }}>{t("channels.allowContact")}</Button>
        </div>)}
        <PrivateChatGuide connection={detail.connection} />
        {!isStream(detail.connection) && <ConnectionEndpoint connection={detail.connection} />}
        <p className="text-sm text-muted-foreground">{t("bots.lastDelivered", {
          time: detail.value.last_delivered_at ? new Date(detail.value.last_delivered_at).toLocaleString(i18n.language) : t("bots.waitingMessage"),
        })}</p>
        <ChannelDeliverySummary deliveries={detail.value.deliveries} profile={detail.connection.adapter_profile} />
        {detail.value.chats.length === 0 ? <EmptyState title={t("channels.noChats")} /> : detail.value.chats.map(chat =>
          <Button key={chat.conversation_id} variant="outline" className="w-full justify-start" onClick={() => void openConversation(chat.conversation_id)
            .catch(e => { if (mounted.current) setError(normalizeChannelError(e)) })}>
            {t(chat.chat_type === "group" ? "channels.groupChat" : "channels.privateChat")} · {chat.external_chat_id}
          </Button>)}
      </div>}
    </AppDialog>
  </AppPage>
}

import { useState } from "react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter, ErrorState, FormField, Notice } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { RuntimeConfigurationFields } from "@/features/chat/components/runtime-configuration-fields"
import { getConversationPreferences } from "@/lib/api/api-client"
import { useActionScope } from "@/lib/app/use-action-scope"
import { type AppError } from "@/lib/app/api-errors"
import { createConnection, type ChannelSession, type ConnectionDraft, type IssuedConnection } from "./api"
import { botPlatforms, isStream, matchesAdapter, onebotPackage, qqPackage, type ChannelAdapter } from "./adapters"
import { channelSaveOutcomeUncertain, normalizeChannelError } from "./errors"
import { ConnectionFields, runtimeDraft, validCredentials } from "./connection-fields"
import { PlatformChoice } from "./platform-choice"
import { ScanView, useProvision } from "./provision"

type Step = "platform" | "basics" | "connect"

export function AddBotDialog({ session, selected, adapters, close, created, refresh }: {
  session: ChannelSession
  selected: string
  adapters: Map<string, ChannelAdapter>
  close: () => void
  created: (issued: IssuedConnection) => void
  refresh: () => void
}) {
  const { t } = useTranslation()
  const [step, setStep] = useState<Step>("platform")
  const [platform, setPlatform] = useState(botPlatforms.includes(selected) ? selected :
    botPlatforms.find(id => adapters.has(id)) ?? qqPackage)
  const [draft, setDraft] = useState<ConnectionDraft>()
  const [method, setMethod] = useState<"scan" | "credentials">("scan")
  const [mode, setMode] = useState<"stream" | "webhook">("stream")
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const freeze = useActionScope(platform)
  const adapter = adapters.get(platform)
  const socket = platform === onebotPackage
  const stream = !!adapter?.platformSetup && mode === "stream"
  const scan = !!adapter?.platformSetup && method === "scan"
  const provision = useProvision(session, row => finish({ connection: row, token: "" }), unknown)
  const locked = busy || uncertain
  const title = adapters.has(selected) && platform === selected
    ? t("packages.connect", { platform: adapters.get(selected)!.name }) : t("bots.add")
  const enabled = adapter && (step === "platform" || draft && draft.display_name.trim() && draft.runtime_config.model_profile_id &&
    (step === "basics" || scan || validCredentials(draft, adapter, stream, false)))
  const stepIndex = step === "platform" ? 1 : step === "basics" ? 2 : 3

  function unknown() {
    setUncertain(true)
    refresh()
  }
  function finish(result: IssuedConnection) {
    const row = result?.connection
    if (!row?.id || row.protocol !== platform || !matchesAdapter(row, adapter) ||
      (socket && !result.token) || isStream(row) !== stream) {
      unknown()
      return
    }
    created(result)
  }
  function choose(id: string) {
    if (platform === id) return
    setPlatform(id)
    setError(null)
    setDraft(undefined)
    setMethod("scan")
    setMode("stream")
  }
  function dismiss() {
    if (busy) return
    if (provision.state?.waiting || uncertain) refresh()
    close()
  }
  function back() {
    if (locked) return
    if (provision.state?.waiting) refresh()
    provision.clear()
    setError(null)
    if (step === "platform") close()
    else setStep(step === "basics" ? "platform" : "basics")
  }
  async function next() {
    if (!enabled || !adapter || locked || provision.state?.waiting) return
    const owns = freeze()
    setError(null)
    if (step === "platform") {
      if (!draft) {
        setBusy(true)
        try {
          const { defaults_json } = await getConversationPreferences(session.accessToken)
          if (!owns()) return
          setDraft({ display_name: "", account_id: "", enabled: false, allowed_group_ids: [],
            allowed_private_ids: [], notification_sources: [], runtime_config: runtimeDraft(defaults_json) })
        } catch (cause) {
          if (owns()) setError(normalizeChannelError(cause))
          return
        } finally {
          if (owns()) setBusy(false)
        }
      }
      setStep("basics")
      return
    }
    if (!draft) return
    const displayName = draft.display_name.trim()
    if (step === "basics") setStep("connect")
    if (scan) {
      void provision.start(platform, adapter.revision, displayName, draft.runtime_config)
      return
    }
    if (step === "basics") return
    setBusy(true)
    try {
      const result = await createConnection(session.accessToken, session.expectedSessionId, {
        ...draft, display_name: displayName, account_id: draft.account_id.trim(),
        allowed_private_ids: draft.allowed_private_ids.filter(Boolean), allowed_group_ids: draft.allowed_group_ids.filter(Boolean),
      }, platform, adapter.revision, stream)
      if (owns()) finish(result)
    } catch (cause) {
      if (!owns()) return
      const failure = normalizeChannelError(cause)
      setError(failure)
      if (channelSaveOutcomeUncertain(failure.status)) unknown()
    } finally {
      if (owns()) setBusy(false)
    }
  }

  return <AppDialog open title={title} fullscreenOnMobile
    description={t("bots.step", { step: stepIndex, name: t(`bots.${step}`) })}
    onOpenChange={open => { if (!open) dismiss() }}
    footer={<AppDialogFooter className="max-md:[&>button]:min-h-11">
      {uncertain ? <>
        <Button variant="outline" onClick={dismiss}>{t("bots.toList")}</Button>
        <Button disabled>{t("channels.save")}</Button>
      </> : <>
        <Button type="button" variant="outline" disabled={busy} onClick={back}>
          {t(step === "platform" ? "common.cancel" : "bots.previous")}
        </Button>
        {provision.state?.waiting ? <Button type="button" onClick={dismiss}>{t("bots.cancelScan")}</Button>
          : <Button type="button" disabled={locked || !enabled} onClick={() => void next()}>
            {t(step === "connect" ? scan ? "common.retry" : "channels.save" : scan && step === "basics" ? "bots.getCode" : "bots.next")}
          </Button>}
      </>}
    </AppDialogFooter>}>
    <div key={step} className="space-y-4">
      {step === "platform" && <fieldset disabled={locked}>
        <PlatformChoice platform={platform} choose={choose} adapters={adapters} />
      </fieldset>}
      {step === "basics" && draft && <fieldset className="min-w-0 space-y-4" disabled={locked}>
        <FormField label={t("bots.name")}><FormControl><Input value={draft.display_name} maxLength={80}
          onChange={event => setDraft({ ...draft, display_name: event.target.value })} /></FormControl></FormField>
        <RuntimeConfigurationFields accessToken={session.accessToken} conversationId="" value={draft.runtime_config}
          onChange={runtime_config => setDraft({ ...draft, runtime_config })} title={t("channels.runtime")} description="" />
        {adapter?.platformSetup && <FormField label={t("bots.method")} group>
          <div className="flex flex-wrap gap-2">
            {(["scan", "credentials"] as const).map(value => <Button key={value} type="button"
              variant={method === value ? "secondary" : "outline"} aria-pressed={method === value}
              className="max-md:min-h-11" onClick={() => {
                setMethod(value)
                if (value === "scan") {
                  setMode("stream")
                  setDraft({ ...draft, account_id: "", client_secret: undefined, encrypt_key: undefined, verification_token: undefined,
                    allowed_private_ids: [], allowed_group_ids: [] })
                }
              }}>{t(`bots.${value}`)}</Button>)}
          </div>
          {scan && <p className="text-[13px] text-muted-foreground">{t("bots.scanHint")}</p>}
        </FormField>}
      </fieldset>}
      {step === "connect" && scan && provision.state && <ScanView platform={platform} state={provision.state} />}
      {step === "connect" && !scan && draft && adapter && <fieldset className="min-w-0 space-y-4" disabled={locked}>
        {!socket && !adapter.platformSetup && <p>{t("bots.webhookHint")}</p>}
        {adapter.platformSetup && <FormField label={t("bots.mode")} description={t(stream ? "bots.streamHint" : "bots.webhookHint")}>
          <FormControl><select value={mode} className="h-10 rounded-md border border-input bg-background px-2 text-sm max-md:h-11"
            onChange={event => {
              setMode(event.target.value === "webhook" ? "webhook" : "stream")
              setDraft({ ...draft, encrypt_key: undefined, verification_token: undefined })
            }}>
            <option value="stream">{t("bots.stream")}</option>
            <option value="webhook">{t("bots.webhook")}</option>
          </select></FormControl>
        </FormField>}
        {socket && <Notice>{t("channels.socketBinding")}</Notice>}
        <ConnectionFields adapter={adapter} draft={draft} editing={null} stream={stream} setDraft={setDraft} />
      </fieldset>}
      <ErrorState error={error} />
      {uncertain && <Notice tone="warning">{t("channels.uncertain")}</Notice>}
    </div>
  </AppDialog>
}

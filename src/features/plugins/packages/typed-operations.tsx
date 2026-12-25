import { useState } from "react"
import { useTranslation } from "react-i18next"
import { FormField, FormSection, ToggleField } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { useActionScope } from "@/lib/app/use-action-scope"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { CurrentServiceReceipt } from "../package-receipt"
import { packageUrl, type Installation, type Receipt, type Session } from "./api"
import { usePackageHost } from "./host"
import { PackageHistory, type usePackageOperations } from "./operations"
import { conforms, type TypedOperation, type Values } from "./typed"

type Props = { installation: Installation; session: Session; operations: ReturnType<typeof usePackageOperations> }

function OperationForm({ action, operation, blocked, submit }: {
  action: string; operation: TypedOperation; blocked: boolean; submit: (action: string, input: Values) => Promise<void>
}) {
  const { t } = useTranslation()
  const [fields, setFields] = useState<Record<string, string | boolean>>({})
  const schema = operation.input
  const input = Object.fromEntries(schema.required.map(key => {
    const field = schema.properties[key]
    const v = fields[key]
    if (field.type === "boolean") return [key, v === true]
    if (field.type === "integer") return [key, typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : NaN]
    return [key, v ?? ""]
  }))
  const valid = conforms(schema, input)
  return <form data-package-form={action} onSubmit={e => { e.preventDefault(); if (valid && !blocked) void submit(action, input) }}>
    <FormSection title={operation.title}>
      <p className="text-sm wrap-anywhere text-muted-foreground">{operation.description}</p>
      {schema.required.map(key => {
        const field = schema.properties[key]
        const update = (value: boolean | string) => setFields(old => ({ ...old, [key]: value }))
        if (field.type === "boolean") return <ToggleField key={key} label={key} checked={fields[key] === true}
          onCheckedChange={update} disabled={blocked} className="wrap-anywhere" />
        const value = String(fields[key] ?? "")
        return <FormField key={key} label={key} className="wrap-anywhere" description={field.type === "integer"
          ? t("packages.integerRange", { min: field.minimum, max: field.maximum })
          : t("packages.characterLimit", { used: [...value].length, limit: field.maxLength })}>
          <FormControl>{field.type === "integer"
            ? <Input name={key} inputMode="numeric" value={value} onChange={e => update(e.target.value)} disabled={blocked} required />
            : <Textarea name={key} value={value} onChange={e => update(e.target.value)} disabled={blocked} />}</FormControl>
        </FormField>
      })}
      {!valid && <p role="status" className="text-sm text-muted-foreground">{t("packages.checkInput")}</p>}
      <Button type="submit" className="h-auto max-w-full wrap-anywhere whitespace-normal" disabled={!valid || blocked}>{operation.title}</Button>
    </FormSection>
  </form>
}

export function TypedOperations({ installation, session, operations }: Props) {
  const { manifest, revision, binding } = installation
  const host = usePackageHost()
  const scope = useActionScope(JSON.stringify([session.expectedSessionId, manifest.id, revision, binding]))
  const [completed, setCompleted] = useState<{ receipt: Receipt; requestedAt?: number }>()
  if (manifest.api_version !== 3 || !binding) return null
  const blocked = operations.blocked || !!host?.catalog.error
  async function submit(action: string, input: Values) {
    const active = scope()
    const owns = captureAuthSession(session.accessToken, session.expectedSessionId)
    const requestedAt = host?.catalog.data?.generation
    setCompleted(undefined)
    const receipt = await operations.send(manifest.id, packageUrl(manifest.id) + "/invoke", { action, revision, binding, input })
    if (!active() || !owns() || !receipt || receipt.plugin_id !== manifest.id || receipt.action !== action ||
      receipt.revision !== revision || receipt.binding !== binding) return
    setCompleted({ receipt, requestedAt })
  }
  return <div className="max-w-2xl space-y-6" data-package-page={manifest.id} data-package-revision={revision}>
    {Object.entries(manifest.operations).filter(([, op]) => op.surfaces.includes("page")).map(([id, op]) =>
      <OperationForm key={id} action={id} operation={op} blocked={blocked} submit={submit} />)}
    {completed && <div data-package-current aria-live="polite"><CurrentServiceReceipt session={session}
      id={manifest.id} operation={completed.receipt.operation_id} {...completed} /></div>}
    <PackageHistory id={manifest.id} session={session} />
  </div>
}

import { useTranslation } from "react-i18next"
import { AppDialog, FormField, Notice } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Textarea } from "@/components/ui/textarea"
import { isSocket } from "./adapters"
import { connectionUrl, type ChannelConnection, type IssuedConnection } from "./api"

export function ConnectionEndpoint({ connection }: { connection: ChannelConnection }) {
  const { t } = useTranslation()
  return <FormField label={t(isSocket(connection) ? "channels.socketEndpoint" : "channels.endpoint")}>
    <FormControl><Textarea readOnly value={connectionUrl(connection)} /></FormControl>
  </FormField>
}

export function IssuedDialog({ issued, close }: { issued: IssuedConnection; close: () => void }) {
  const { t } = useTranslation()
  const socket = isSocket(issued.connection)
  return <AppDialog open title={t(socket ? "channels.socketCredentials" : "channels.credentials")}
    description={t(socket ? "channels.socketTokenHint" : "packages.platformHint")} onOpenChange={open => { if (!open) close() }}>
    <div className="space-y-4">
      <ConnectionEndpoint connection={issued.connection} />
      {socket && <FormField label={t("channels.socketToken")}>
        <FormControl><Textarea readOnly autoComplete="off" spellCheck={false} value={issued.token} /></FormControl>
      </FormField>}
      <Notice>{t(socket ? "channels.socketHint" : "packages.botHint")}</Notice>
    </div>
  </AppDialog>
}

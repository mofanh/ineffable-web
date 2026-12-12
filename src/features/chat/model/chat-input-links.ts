import { targetOf } from "@/app/dsh/resource-address"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import { quotedOffsets } from "@/lib/message-quotes"

// Draft decorations and sent links share validation. No lookup occurs here.
export function* inputLinks(text: string) {
  if (!text.includes("](")) return
  const quoted = quotedOffsets(text)
  const links = /\[([^\]\n]*)\]\((conversation:\/\/[\da-f-]+|dsh-resource:\/\/(?:sandbox-file|files\/machine)\/[^\s)]+)\)/gi
  for (const match of text.matchAll(links)) {
    if (quoted(match.index, match[0].length)) continue
    const [, label, address] = match
    const target = targetOf(address)
    const conversation = address.slice("conversation://".length)
    const range = { from: match.index, to: match.index + match[0].length }
    if (target.kind === "machine" && isWorkspaceResourceId(target.environment)) {
      yield { ...range, text: label || target.path, target }
    } else if (address.startsWith("conversation://") && isWorkspaceResourceId(conversation)) {
      yield { ...range, text: label || conversation, target: { kind: "conversation" as const, conversation } }
    }
  }
}

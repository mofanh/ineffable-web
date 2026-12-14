import { targetOf } from "@/app/dsh/resource-address"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import { quotedOffsets } from "@/lib/message-quotes"
import { splitChatInput } from "./chat-input-references"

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

// Use the same parsed links and skill references as the editor. Quoted
// examples, Workspace attachments and ordinary prose don't bind a machine.
export function machineReferenceRequirement(content: string, environmentId: string) {
  let required = false
  for (const { target } of inputLinks(content)) {
    if (target.kind !== "machine") continue
    if (target.environment !== environmentId) return "mismatch"
    required = true
  }
  if (content.includes("$<remote-sandbox::")) {
    for (const { token } of splitChatInput(content, "").skillReferences) {
      if (!token.startsWith("$<remote-sandbox::")) continue
      // Built-in skills run on the selected machine. Discovered skills also
      // carry the identity of the machine on which they were discovered.
      const builtIn = token.startsWith("$<remote-sandbox::builtin:")
      if (!environmentId || (!builtIn && !token.startsWith(`$<remote-sandbox::sandbox:${environmentId}:`))) return "mismatch"
      required = true
    }
  }
  return required ? "required" : "optional"
}

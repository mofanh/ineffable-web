import assert from "node:assert/strict"
import { fileMentionAt, splitFileReferences, joinFileReferences, referenceMarkdown, referenceUri, mergeReferences } from "../src/lib/workspace-file-reference.ts"
import { draftQuotes, messageQuotes, recallQuotedInput, quoteBlock, quotePrompt } from "../src/lib/message-quotes.ts"
import { joinChatInput, splitChatInput } from "../src/features/chat/model/chat-input-references.ts"
const a = { workspaceId: "11111111-1111-1111-1111-111111111111", objectId: "22222222-2222-2222-2222-222222222222", versionId: "33333333-3333-3333-3333-333333333333", label: "空间 A/报告 [中文](1).pdf" }
const b = { ...a, workspaceId: "44444444-4444-4444-4444-444444444444", objectId: "55555555-5555-5555-5555-555555555555", label: "空间 B/报告 [中文](1).pdf" }
const text = "比较这些资料，保留后面的文字。"
assert.deepEqual(splitFileReferences(joinFileReferences(text, [a, b, a])), { text, references: [a, b] })
for (const body of ["line\n", "line\n\n", "\n", "", "line\nnext line\n"]) {
  assert.equal(splitFileReferences(joinFileReferences(body, [a, b])).text, body, "references preserve user newlines")
}
assert.deepEqual(mergeReferences([a], [b, a]), [a, b])
const copied = [referenceMarkdown(a), referenceMarkdown(b)].join(" and ")
assert.deepEqual(splitFileReferences(copied).references, [a, b])
assert.deepEqual(splitFileReferences("https://local.test/workspace/old/objects/file").references, [])
assert.equal(splitFileReferences("[fake](workspace://bad/object/version)").references.length, 0)
assert.equal(splitFileReferences(`[fake](${referenceUri(a)}/suffix)`).references.length, 0)
const trigger = fileMentionAt("前文 @报 后文", 5)
assert.deepEqual(trigger, { start: 3, end: 5, query: "报" })
assert.equal(fileMentionAt("name@example.com", 16), null)
const sample = "line 1\r\n    return $<plugin::id>\r\n" + referenceMarkdown(a)
const quoted = quoteBlock(sample) + " "
const source = "开头" + quoted + "接着看" + quoteBlock("A\n\nB") + " 结尾"
const sent = "开头\n\n> line 1\n>     return $<plugin::id>\n> " + referenceMarkdown(a) + "\n\n接着看\n\n> A\n> \n> B\n\n结尾"
assert.equal(quotePrompt(source), sent)
const indented = "开头  " + quoteBlock("q") + "     return x\n\n" + quoteBlock("r") + " \n\n  尾声"
const preserved = "开头  \n\n> q\n\n    return x\n\n\n\n> r\n\n\n\n  尾声"
assert.equal(quotePrompt(indented), preserved)
assert.equal(quotePrompt(recallQuotedInput(preserved)), preserved)
assert.deepEqual(splitFileReferences("> [bad\n\n" + referenceMarkdown(b)).references, [b])
assert.equal(quotePrompt(recallQuotedInput(sent)), sent)
assert.equal(draftQuotes(recallQuotedInput(quoted.trim() + "\n\n" + quoted.trim())).length, 2)
assert.deepEqual(draftQuotes(source).map(item => item.text), messageQuotes(sent).map(item => item.text))
assert.equal(quotePrompt(quoted + quoted), [quoted.trim(), quoted.trim()].join("\n\n"))
assert.equal(draftQuotes("x\n> manual\nend").length, 0)
assert.deepEqual(messageQuotes("x > y\n    > shell\n>skip"), [])
for (const value of [source, sent]) {
  const content = joinFileReferences(value + "\n[Active]($<plugin::active>)", [b])
  const mixed = splitChatInput(content, "Skill")
  assert.deepEqual(mixed.fileReferences, [b])
  assert.deepEqual(mixed.skillReferences.map(item => item.token), ["$<plugin::active>"])
  assert.equal(joinChatInput(mixed), content)
}
console.log("Workspace references: immutable multi-space identities, escaping, dedupe, portable reference clipboard and cursor selection passed")

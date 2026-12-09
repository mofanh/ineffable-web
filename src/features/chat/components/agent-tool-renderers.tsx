import * as React from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { ToolCallView } from "@/features/chat/chat-pane-state"
import { objectValue, parseJsonObject, stringValue } from "@/features/chat/model/chat-parsing"
import { normalizeAppError } from "@/lib/app/api-errors"
import { i18n } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"
import { CircleHelpIcon, SendIcon } from "lucide-react"
import { ToolCallShell } from "@/features/chat/components/tool-call-shell"

type UserInputOption = {
  label: string
  description: string
  recommended: boolean
}

type UserInputQuestion = {
  id: string
  header: string
  question: string
  options: UserInputOption[]
}

export type AgentUserInputResponse = {
  toolId: string
  needId: string
  runId: string
  input: string
}

function cleanRecommendedLabel(label: string) {
  return label.replace(/\s*\((?:recommended|推荐)\)\s*$/i, "").trim()
}

function parseQuestions(raw: unknown): UserInputQuestion[] {
  const root = objectValue(raw)
  const blockingNeed = objectValue(root?.blocking_need)
  const questions = Array.isArray(root?.questions)
    ? root.questions
    : Array.isArray(blockingNeed?.questions)
      ? blockingNeed.questions
      : []

  return questions.flatMap((candidate, questionIndex) => {
    const question = objectValue(candidate)
    if (!question) return []
    const options = Array.isArray(question.options)
      ? question.options.flatMap((optionCandidate, optionIndex) => {
          const option = objectValue(optionCandidate)
          const rawLabel = stringValue(option?.label).trim()
          if (!rawLabel) return []
          return [
            {
              label: cleanRecommendedLabel(rawLabel),
              description: stringValue(option?.description).trim(),
              recommended:
                option?.recommended === true ||
                /\((?:recommended|推荐)\)\s*$/i.test(rawLabel) ||
                optionIndex === 0,
            },
          ]
        })
      : []
    const questionText = stringValue(question.question).trim()
    if (!questionText || options.length === 0) return []
    return [
      {
        id: stringValue(question.id).trim() || `question_${questionIndex + 1}`,
        header: stringValue(question.header).trim(),
        question: questionText,
        options,
      },
    ]
  })
}

function requestUserInputQuestions(tool: ToolCallView) {
  const input = parseJsonObject(tool.input)
  const inputQuestions = parseQuestions(input)
  if (inputQuestions.length > 0) return inputQuestions

  const output = parseJsonObject(tool.output)
  return parseQuestions(output)
}

function buildResolutionInput(
  questions: UserInputQuestion[],
  selections: Record<string, string>,
  customAnswers: Record<string, string>
) {
  return questions
    .map((question) => {
      const selected = selections[question.id]
      const answer =
        selected === "__other__" ? customAnswers[question.id]?.trim() : selected
      if (questions.length === 1) return answer ?? ""
      return `${question.header || question.question}: ${answer ?? ""}`
    })
    .join("\n")
}

function RequestUserInputCard({
  tool,
  inspect,
  canRespond,
  onSubmit,
}: {
  tool: ToolCallView
  inspect?: React.ReactNode
  canRespond: boolean
  onSubmit?: (response: AgentUserInputResponse) => Promise<void>
}) {
  const questions = React.useMemo(() => requestUserInputQuestions(tool), [tool])
  const [selections, setSelections] = React.useState<Record<string, string>>({})
  const [customAnswers, setCustomAnswers] = React.useState<Record<string, string>>({})
  const [isSubmitting, setIsSubmitting] = React.useState(false)
  const [error, setError] = React.useState("")
  const isAnswered = Boolean(tool.responseMessageId)
  const isInteractive =
    !isAnswered && tool.status === "waiting" && canRespond && Boolean(onSubmit) && Boolean(tool.runId)
  const isComplete = questions.every((question) => {
    const selected = selections[question.id]
    return Boolean(
      selected &&
        (selected !== "__other__" || customAnswers[question.id]?.trim())
    )
  })

  return (
    <ToolCallShell
      tool={tool}
      inspect={inspect}
      title={i18n.t("chat.agent.userInputTitle")}
      statusLabel={isAnswered ? i18n.t("chat.agent.answerSubmitted") : tool.status === "succeeded" ? i18n.t("chat.agent.questionClosed") : undefined}
      icon={
        <CircleHelpIcon className="size-3.5 flex-none text-amber-600 dark:text-amber-400" />
      }
      defaultOpen={tool.status === "waiting"}
      autoOpenActive={false}
      autoOpenWaiting
      lockOpen={isInteractive}
      className="rounded-xl border border-border/70 bg-muted/20 p-3"
    >
      <div className="space-y-4 pr-1">
        {questions.map((question, questionIndex) => (
          <fieldset key={question.id} className="space-y-2.5">
            <legend className="w-full">
              <span className="flex items-center gap-2">
                {question.header ? (
                  <Badge
                    variant="outline"
                    className="h-5 rounded-full border-amber-500/25 bg-background/70 px-1.5 text-[10px] text-amber-700 dark:text-amber-400"
                  >
                    {question.header}
                  </Badge>
                ) : null}
                {questions.length > 1 ? (
                  <span className="text-[10px] text-foreground/45">
                    {questionIndex + 1}/{questions.length}
                  </span>
                ) : null}
              </span>
              <span className="mt-1.5 block text-[13px] font-medium leading-5 text-foreground/85">
                {question.question}
              </span>
            </legend>

            {!isAnswered && <div className="grid gap-2" role="radiogroup">
              {question.options.map((option) => {
                const selected = selections[question.id] === option.label
                return (
                  <button
                    key={option.label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!isInteractive || isSubmitting}
                    onClick={() => {
                      setSelections((current) => ({
                        ...current,
                        [question.id]: option.label,
                      }))
                      setError("")
                    }}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left transition-colors",
                      selected
                        ? "border-foreground/35 bg-muted/70"
                        : "border-border/70 bg-background/55 hover:border-foreground/20 hover:bg-background/80",
                      (!isInteractive || isSubmitting) && "cursor-default"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          "size-3.5 rounded-full border",
                          selected
                            ? "border-amber-600 bg-amber-600 shadow-[inset_0_0_0_3px_var(--color-background)] dark:border-amber-400 dark:bg-amber-400"
                            : "border-foreground/25"
                        )}
                      />
                      <span className="font-medium text-foreground/82">{option.label}</span>
                      {option.recommended ? (
                        <Badge className="h-5 rounded-full border border-emerald-500/25 bg-foreground/5 px-1.5 text-[10px] text-emerald-700 shadow-none dark:text-emerald-400">
                          {i18n.t("chat.agent.recommended")}
                        </Badge>
                      ) : null}
                    </span>
                    {option.description ? (
                      <span className="mt-1 block pl-5.5 text-[11px] leading-5 text-foreground/58">
                        {option.description}
                      </span>
                    ) : null}
                  </button>
                )
              })}

              <button
                type="button"
                role="radio"
                aria-checked={selections[question.id] === "__other__"}
                disabled={!isInteractive || isSubmitting}
                onClick={() =>
                  setSelections((current) => ({
                    ...current,
                    [question.id]: "__other__",
                  }))
                }
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  selections[question.id] === "__other__"
                    ? "border-foreground/35 bg-muted/70"
                    : "border-border/70 bg-background/55 hover:border-foreground/20 hover:bg-background/80",
                  (!isInteractive || isSubmitting) && "cursor-default"
                )}
              >
                <span className="font-medium text-foreground/82">
                  {i18n.t("chat.agent.otherOption")}
                </span>
              </button>
              {selections[question.id] === "__other__" ? (
                <Input
                  value={customAnswers[question.id] ?? ""}
                  disabled={!isInteractive || isSubmitting}
                  placeholder={i18n.t("chat.agent.otherPlaceholder")}
                  onChange={(event) =>
                    setCustomAnswers((current) => ({
                      ...current,
                      [question.id]: event.target.value,
                    }))
                  }
                  className="h-9 bg-background/70 text-xs"
                />
              ) : null}
            </div>}
          </fieldset>
        ))}

        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {isAnswered ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-400">
            {i18n.t("chat.agent.answerSubmitted")}
          </p>
        ) : isInteractive ? (
          <Button
            type="button"
            size="sm"
            disabled={!isComplete || isSubmitting}
            onClick={() => {
              if (!onSubmit || !isComplete) return
              setIsSubmitting(true)
              setError("")
              void onSubmit({
                toolId: tool.id,
                needId: tool.needId ?? tool.protocolId ?? tool.id,
                runId: tool.runId as string,
                input: buildResolutionInput(questions, selections, customAnswers),
              })
                .catch((submitError) => {
                  setError(
                    normalizeAppError(submitError, {
                      fallbackMessage: i18n.t("chat.agent.answerSubmitFailed"),
                    }).message
                  )
                })
                .finally(() => setIsSubmitting(false))
            }}
          >
            <SendIcon />
            {isSubmitting
              ? i18n.t("chat.agent.answerSubmitting")
              : i18n.t("chat.agent.submitAnswer")}
          </Button>
        ) : (
          <p className="text-xs text-foreground/55">
            {i18n.t("chat.agent.inputNoLongerActive")}
          </p>
        )}
      </div>
    </ToolCallShell>
  )
}

export type ToolRendererProps = {
  tool: ToolCallView
  inspect?: React.ReactNode
  canRespondToUserInput: boolean
  onSubmitUserInput?: (response: AgentUserInputResponse) => Promise<void>
}

function todoStatus(raw: unknown): "pending" | "in_progress" | "completed" {
  return raw === "completed" || raw === "in_progress" ? raw : "pending"
}

function renderTodoReceipt({ tool, inspect }: Pick<ToolRendererProps, "tool" | "inspect">) {
  const result = parseJsonObject(tool.output)
  const todo = objectValue(result?.todo)
  const counts = objectValue(result?.counts)
  const changes = objectValue(result?.changes)
  if (!Array.isArray(todo?.items) || typeof counts?.completed !== "number") return null
  const items = todo.items.flatMap((value: unknown) => {
    const item = objectValue(value)
    return typeof item?.content === "string" ? [{ content: item.content, status: todoStatus(item.status) }] : []
  })
  const updated = Array.isArray(changes?.items) ? changes.items.flatMap((value: unknown) => {
    const item = objectValue(value)
    const kind = item?.kind
    return typeof item?.content === "string" && (kind === "added" || kind === "updated" || kind === "moved" || kind === "removed")
      ? [{ content: item.content, kind, status: todoStatus(item.status), previous: item.previous_status ? todoStatus(item.previous_status) : null }] : []
  }) : null
  const changed = new Set(updated?.map(item => item.content))
  const unchanged = items.filter(item => !changed.has(item.content))
  const statusLabel = (status: ReturnType<typeof todoStatus>) => i18n.t(`planning.todoStatus.${status}`)
  const rows = (list: typeof items) => <ul className="space-y-1">{list.map(item => <li key={item.content} className="flex gap-2">
    <span className="shrink-0">{statusLabel(item.status)}</span>
    <span className="min-w-0 break-words text-foreground">{item.content}</span>
  </li>)}</ul>
  return <ToolCallShell tool={tool} inspect={inspect} title={i18n.t("planning.todoUpdate")}
    summary={i18n.t("chat.plan.progress", { completed: counts.completed, total: items.length })}>
    <div className="space-y-1.5 px-2 py-1 text-xs text-muted-foreground" data-todo-receipt={todo.seq}>
      {changes && (changes.added || changes.updated || changes.removed) ? <p>{i18n.t("planning.todoChanges", {
        added: changes.added, updated: changes.updated, removed: changes.removed,
      })}</p> : updated && items.length > 0 ? <p>{i18n.t("planning.todoUnchanged")}</p> : null}
      {items.length === 0 && <p>{i18n.t("planning.todoCleared")}</p>}
      {updated && updated.length > 0 && <ul className="space-y-1">{updated.map(item => <li key={item.content} data-todo-change={item.kind} className="flex flex-wrap gap-x-2">
        <span>{i18n.t(`planning.todoChange.${item.kind}`)}</span>
        <span>{item.previous && `${statusLabel(item.previous)} → `}{statusLabel(item.status)}</span>
        <span className="min-w-0 break-words text-foreground">{item.content}</span>
      </li>)}</ul>}
      {updated && unchanged.length > 0 ? <details>
        <summary>{i18n.t("planning.todoUnchangedCount", { count: unchanged.length })}</summary>
        {rows(unchanged)}
      </details> : !updated && items.length > 0 ? rows(items) : null}
    </div>
  </ToolCallShell>
}

export function renderSpecializedTool({ tool, inspect, canRespondToUserInput, onSubmitUserInput }: ToolRendererProps) {
  if (tool.name === "todo_write" && tool.status === "succeeded") {
    return renderTodoReceipt({ tool, inspect })
  }
  if (tool.name !== "request_user_input") return null
  return (
    <RequestUserInputCard
      key={JSON.stringify([tool.runId, tool.needId ?? tool.protocolId ?? tool.id])}
      tool={tool}
      inspect={inspect}
      canRespond={canRespondToUserInput}
      onSubmit={onSubmitUserInput}
    />
  )
}

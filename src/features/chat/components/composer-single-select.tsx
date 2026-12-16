import { FormControl } from "@/components/app/form"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"

export type ComposerSingleSelectOption = {
  value: string
  label: string
  detailLabel?: string
  group?: { id: string; label: string }
  disabled?: boolean
  searchText?: string
  searchOnly?: boolean
  description?: string
  trailingContent?: React.ReactNode
  supportingContent?: React.ReactNode
}

export type ComposerSingleSelectHandle = { openOptions: () => void }

type SecondaryChoice = {
  label: string
  value: string
  options: ComposerSingleSelectOption[]
  onValueChange: (value: string) => void
  inline?: {
    icon: React.ReactNode
    placeholder: string
    searchPlaceholder: string
    emptyLabel: string
    disabled?: boolean
  }
}

type ComposerSingleSelectProps = {
  value: string
  options: ComposerSingleSelectOption[]
  icon: React.ReactNode
  label: string
  placeholder: string
  emptyLabel: string
  searchPlaceholder?: string
  clearSearchLabel?: string
  compact?: boolean
  loading?: boolean
  loadingLabel?: string
  disabled?: boolean
  error?: string | null
  onRetry?: () => void
  retryLabel?: string
  className?: string
  onOpenChange?: (open: boolean) => void
  onValueChange: (value: string) => void
  secondaryChoice?: SecondaryChoice
  summaryLabel?: string
  backLabel?: string
  ref?: React.Ref<ComposerSingleSelectHandle>
}

function searchRank(option: ComposerSingleSelectOption, query: string, compact: boolean) {
  if (!query) return 0
  const name = option.label.toLocaleLowerCase()
  const text = `${option.detailLabel ?? option.label} ${option.searchText ?? ""}`.toLocaleLowerCase()
  if (compact && name.startsWith(query)) return 0
  if (text.includes(query)) return 1
  if (!compact) return Infinity
  let offset = 0
  for (const character of query) {
    const next = name.indexOf(character, offset)
    if (next < 0) return Infinity
    offset = next + character.length
  }
  return 2
}

export function ComposerSingleSelect({
  value,
  options: primaryOptions,
  icon,
  label: primaryLabel,
  placeholder,
  emptyLabel: primaryEmptyLabel,
  searchPlaceholder: primarySearchPlaceholder,
  clearSearchLabel,
  compact = false,
  loading = false,
  loadingLabel,
  disabled: pickerDisabled,
  error,
  onRetry,
  retryLabel,
  className,
  onOpenChange,
  onValueChange,
  secondaryChoice,
  summaryLabel,
  backLabel,
  ref,
}: ComposerSingleSelectProps) {
  const [open, setOpen] = React.useState(false)
  const [pane, setPane] = React.useState<"summary" | "primary" | "secondary">("summary")
  const [query, setQuery] = React.useState("")
  const [highlightedValue, setHighlightedValue] = React.useState<string | null>(null)
  const popoverRef = React.useRef<HTMLDivElement>(null)
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const optionRefs = React.useRef(new Map<string, HTMLButtonElement>())
  const primaryButton = React.useRef<HTMLButtonElement>(null)
  const secondaryButton = React.useRef<HTMLButtonElement>(null)
  const summaryFocus = React.useRef<"primary" | "secondary">("primary")
  const focusOnPaneChange = React.useRef(false)
  const listboxId = React.useId()
  const inline = secondaryChoice?.inline
  const hasSummary = Boolean(summaryLabel || (secondaryChoice && !inline))
  const secondary = pane === "secondary" ? secondaryChoice : undefined
  const activePane = secondary ? "secondary" : hasSummary && pane !== "primary" ? "summary" : "primary"
  const disabled = pickerDisabled || secondary?.inline?.disabled
  const options = secondary?.options ?? primaryOptions
  const selectedValue = secondary?.value ?? value
  const label = secondary?.label ?? primaryLabel
  const searchPlaceholder = activePane === "primary" ? primarySearchPlaceholder : secondary?.inline?.searchPlaceholder
  const emptyLabel = secondary?.inline?.emptyLabel ?? primaryEmptyLabel
  const selectedOption = primaryOptions.find((option) => option.value === value)
  const selectedLabel = selectedOption?.label ?? placeholder
  const selectedDetail = selectedOption?.detailLabel ?? selectedLabel
  const secondaryLabel = secondaryChoice?.options.find(option => option.value === secondaryChoice.value)?.label ?? inline?.placeholder
  const inlineDescription = inline && secondaryLabel ? `${secondaryChoice?.label}: ${secondaryLabel}` : undefined
  const triggerDetail = !inline && secondaryLabel ? `${selectedDetail} · ${secondaryChoice?.label} ${secondaryLabel}` : selectedDetail
  const showSearch = Boolean(searchPlaceholder && (
    options.some(option => option.searchOnly && option.value !== selectedValue) ||
    options.filter(option => !option.disabled).length > 4
  ))
  const normalizedQuery = showSearch ? query.trim().toLocaleLowerCase() : ""
  const compactSearch = compact && showSearch
  const groups = React.useMemo(() => {
    const byGroup = new Map<string | undefined, { label?: string; items: Array<{ option: ComposerSingleSelectOption; rank: number }> }>()
    for (const option of options) {
      if (showSearch && !normalizedQuery && option.searchOnly && option.value !== selectedValue) continue
      const key = option.group?.id
      let group = byGroup.get(key)
      if (!group) {
        group = { label: option.group?.label, items: [] }
        byGroup.set(key, group)
      }
      const rank = searchRank(option, normalizedQuery, compact)
      if (Number.isFinite(rank)) group.items.push({ option, rank })
    }
    return Array.from(byGroup, ([key, group]) => ({
      key,
      label: group.label,
      options: group.items.sort((first, second) => first.rank - second.rank).map(item => item.option),
    })).filter(group => group.options.length)
  }, [options, normalizedQuery, compact, showSearch, selectedValue])
  const enabledOptions = React.useMemo(() => groups.flatMap(group => group.options.filter(option => !option.disabled)), [groups])
  const activeOption = enabledOptions.find(option => option.value === highlightedValue) ??
    ((!compactSearch || !normalizedQuery) ? enabledOptions.find(option => option.value === selectedValue) : undefined) ??
    enabledOptions[0]
  const activeValue = activeOption?.value

  React.useLayoutEffect(() => {
    if (open && compactSearch && activeValue && document.activeElement === searchInputRef.current) {
      optionRefs.current.get(activeValue)?.scrollIntoView({ block: "nearest" })
    }
  }, [activeValue, compactSearch, open])

  function focusPane() {
    if (activePane === "summary") {
      const row = summaryFocus.current === "secondary" ? secondaryButton.current : null
      const target = row ?? primaryButton.current
      target?.focus()
      return
    }
    if (inline && activePane === "primary" && summaryFocus.current === "secondary" && !inline.disabled) {
      secondaryButton.current?.focus()
      return
    }
    const option = activeValue !== undefined ? optionRefs.current.get(activeValue) : undefined
    if (compactSearch && searchInputRef.current && !window.matchMedia("(pointer: coarse)").matches) {
      searchInputRef.current.focus({ preventScroll: true })
      option?.scrollIntoView({ block: "nearest" })
    } else {
      (option ?? popoverRef.current)?.focus()
    }
  }

  React.useLayoutEffect(() => {
    if (open && focusOnPaneChange.current) {
      focusOnPaneChange.current = false
      focusPane()
    }
  })

  function changeOpen(next: boolean) {
    if (!next) {
      setQuery("")
      setHighlightedValue(null)
      setPane("summary")
      summaryFocus.current = "primary"
      focusOnPaneChange.current = false
    }
    setOpen(next)
    onOpenChange?.(next)
  }

  function changeQuery(next: string) {
    setQuery(next)
    setHighlightedValue(null)
  }

  function showPane(next: typeof pane) {
    if (next !== "summary" && !(inline && next === "primary")) summaryFocus.current = next
    changeQuery("")
    focusOnPaneChange.current = true
    setPane(next)
  }

  React.useImperativeHandle(ref, () => ({
    openOptions() {
      if (pickerDisabled) return
      if (hasSummary) showPane("primary")
      changeOpen(true)
    },
  }))

  function choose(option: ComposerSingleSelectOption) {
    if (disabled || option.disabled) return
    const changeValue = secondary?.onValueChange ?? onValueChange
    changeValue(option.value)
    changeOpen(false)
  }

  function optionId(optionValue: string) {
    return `${listboxId}-${encodeURIComponent(optionValue)}`
  }

  function focusOption(option?: ComposerSingleSelectOption) {
    if (option) optionRefs.current.get(option.value)?.focus()
  }

  function handleOptionKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, option: ComposerSingleSelectOption) {
    const index = enabledOptions.findIndex(item => item.value === option.value)
    const length = enabledOptions.length
    if (event.key === "ArrowDown") {
      event.preventDefault()
      focusOption(enabledOptions[compact ? (index + 1) % length : Math.min(index + 1, length - 1)])
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      if (index === 0 && showSearch) searchInputRef.current?.focus()
      else focusOption(enabledOptions[compact ? (index + length - 1) % length : Math.max(index - 1, 0)])
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      focusOption(event.key === "Home" ? enabledOptions[0] : enabledOptions.at(-1))
    }
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "ArrowDown" || (compactSearch && event.key === "ArrowUp")) {
      event.preventDefault()
      if (!compactSearch) {
        focusOption(enabledOptions[0])
      } else if (enabledOptions.length) {
        const index = enabledOptions.findIndex(option => option.value === activeValue)
        const delta = event.key === "ArrowDown" ? 1 : -1
        const next = enabledOptions[(index + delta + enabledOptions.length) % enabledOptions.length]
        setHighlightedValue(next.value)
      }
    } else if (compactSearch && (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey && activeOption))) {
      event.preventDefault()
      if (activeOption) choose(activeOption)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={changeOpen}
    >
      <PopoverTrigger asChild><FormControl>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn(
            "h-8 w-full min-w-0 justify-start gap-1 rounded-full px-2 text-xs font-normal",
            selectedOption ? "text-foreground" : "text-muted-foreground",
            className
          )}
          aria-label={`${primaryLabel}: ${triggerDetail}`}
          aria-description={inlineDescription}
          title={inlineDescription ? `${triggerDetail} · ${inlineDescription}` : triggerDetail}
          aria-busy={loading}
          disabled={pickerDisabled}
        >
          {icon}
          <span className="sr-only">{primaryLabel}: </span>
          <span className="min-w-0 flex-1 truncate text-left">
            {selectedLabel}
          </span>
          {!inline && secondaryLabel && <span className="max-w-[45%] shrink-0 truncate text-muted-foreground @max-[360px]/chat-composer:sr-only">{secondaryLabel}</span>}
          {loading && (open || !selectedOption) ? (
            <LoaderCircleIcon className="size-3 shrink-0 animate-spin" />
          ) : (
            <ChevronDownIcon className={cn("size-3 shrink-0 opacity-65 motion-safe:transition-transform", open && "rotate-180")} />
          )}
        </Button>
      </FormControl></PopoverTrigger>
      <PopoverContent
        ref={popoverRef}
        align={compact ? "end" : "start"}
        side="top"
        sideOffset={compact ? 8 : 4}
        collisionPadding={compact ? 12 : undefined}
        aria-label={label}
        className={cn("flex flex-col overflow-hidden rounded-xl p-1",
          compact ? "max-h-[min(22rem,var(--radix-popover-content-available-height))] w-64 max-w-[calc(100vw-1.5rem)]" :
            "max-h-(--radix-popover-content-available-height) w-60 max-w-[calc(100vw-2rem)]",
          options.some(option => option.trailingContent) && "w-72")}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusOnPaneChange.current = false
          focusPane()
        }}
        onEscapeKeyDown={event => {
          if ((hasSummary || secondary) && activePane !== "summary") {
            event.preventDefault()
            showPane(hasSummary ? "summary" : "primary")
          }
        }}
      >
        {activePane === "summary" ? (
          <div className="grid gap-0.5 p-0.5" onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
              event.preventDefault()
              const towardPrimary = event.key === "Home" ||
                (event.key !== "End" && document.activeElement === secondaryButton.current)
              const row = towardPrimary ? primaryButton.current : secondaryButton.current
              const target = row ?? primaryButton.current
              target?.focus()
            } else if (event.key === "ArrowRight") {
              event.preventDefault()
              showPane(document.activeElement === secondaryButton.current ? "secondary" : "primary")
            }
          }}>
            <Button ref={primaryButton} type="button" variant="ghost"
              className="justify-start gap-2 rounded-lg px-2.5 font-normal" onClick={() => showPane("primary")}>
              <span className="shrink-0">{summaryLabel ?? primaryLabel}</span>
              <span className="ms-auto min-w-0 truncate text-muted-foreground" title={selectedDetail}>{selectedLabel}</span>
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
            {secondaryChoice && <Button ref={secondaryButton} type="button" variant="ghost"
              className="justify-start gap-2 rounded-lg px-2.5 font-normal" onClick={() => showPane("secondary")}>
              <span className="shrink-0">{secondaryChoice.label}</span>
              <span className="ms-auto min-w-0 truncate text-muted-foreground">{secondaryLabel}</span>
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>}
          </div>
        ) : <>
        {(hasSummary || secondary) && (
          <Button type="button" variant="ghost" size="sm" onClick={() => showPane(hasSummary ? "summary" : "primary")}
            aria-label={backLabel} title={backLabel} className="mb-0.5 h-7 shrink-0 justify-start gap-1 rounded-lg px-1.5 text-xs font-medium text-muted-foreground">
            <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
            {label}
          </Button>
        )}
        {!compact && !showSearch && !secondary && <div className="px-2.5 py-1 text-[11px] font-normal text-muted-foreground">
          {label}
        </div>}
        {showSearch ? (
          <div className={compact ? "shrink-0 border-b border-border px-1 pb-1" : "-mx-1 mb-1 border-b border-border px-3 pb-1.5 pt-1"}>
            <div className="relative">
              {!compact && <SearchIcon className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />}
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(event) => changeQuery(event.target.value)}
                onKeyDown={handleSearchKeyDown}
                aria-label={searchPlaceholder}
                role={compactSearch ? "combobox" : "searchbox"}
                aria-expanded={compactSearch ? open : undefined}
                aria-autocomplete={compactSearch ? "list" : undefined}
                aria-controls={listboxId}
                aria-activedescendant={compactSearch && activeValue && !disabled ? optionId(activeValue) : undefined}
                placeholder={searchPlaceholder}
                autoComplete="off"
                className={compact ? "h-8 border-transparent pl-2 pr-9 shadow-none dark:bg-transparent focus-visible:border-transparent focus-visible:ring-1 focus-visible:ring-ring/30 md:text-xs [@media(pointer:coarse)]:text-base" : "h-8 pl-7 text-xs"}
              />
              {compactSearch && query && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-label={clearSearchLabel}
                  onClick={() => { changeQuery(""); searchInputRef.current?.focus() }}
                ><XIcon /></Button>
              )}
            </div>
          </div>
        ) : !compact && (
          <div className="bg-border -mx-1 my-1 h-px" />
        )}
        {loading && loadingLabel ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground"
          >
            <LoaderCircleIcon className="size-3.5 animate-spin" />
            <span>{loadingLabel}</span>
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="flex items-center gap-2 px-2 py-2 text-xs text-destructive">
            <span className="min-w-0 flex-1">{error}</span>
            {onRetry ? <Button type="button" size="xs" variant="outline" disabled={loading} onClick={onRetry}>{retryLabel}</Button> : null}
          </div>
        ) : null}
        <div
          id={listboxId}
          role="listbox"
          aria-label={label}
          className={cn("min-h-0 overflow-y-auto overscroll-contain", compact && "scroll-pt-7 py-0.5")}
        >
          {groups.map(group => (
            <div key={group.key ?? ""} role={group.label ? "group" : undefined} aria-label={group.label}>
              {group.label && (
                <div className="sticky top-0 z-10 truncate bg-popover px-2.5 py-1 text-xs leading-5 text-muted-foreground" title={group.label}>
                  {group.label}
                </div>
              )}
              {group.options.map(option => (
                <button
                  key={option.value}
                  ref={element => {
                    if (element) optionRefs.current.set(option.value, element)
                    else optionRefs.current.delete(option.value)
                  }}
                  type="button"
                  role="option"
                  id={optionId(option.value)}
                  aria-label={option.detailLabel}
                  aria-description={option.description}
                  aria-selected={option.value === selectedValue}
                  disabled={disabled || option.disabled}
                  tabIndex={option.value === activeValue ? 0 : -1}
                  title={compact ? option.detailLabel ?? option.label : option.description}
                  data-highlighted={compactSearch && option.value === activeValue ? "" : undefined}
                  className={cn("focus:bg-accent focus:text-accent-foreground relative flex w-full cursor-default gap-1.5 rounded-lg px-2.5 pr-7 text-left outline-none select-none disabled:text-muted-foreground",
                    compact ? "min-h-8 items-center py-1 enabled:hover:bg-accent data-highlighted:bg-accent [@media(pointer:coarse)]:min-h-10" :
                      "min-h-9 items-center py-1.5 enabled:hover:bg-accent [@media(pointer:coarse)]:min-h-10")}
                  onKeyDown={event => handleOptionKeyDown(event, option)}
                  onFocus={compactSearch ? () => setHighlightedValue(option.value) : undefined}
                  onClick={() => choose(option)}
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-[13px] font-normal leading-5", compact ? "truncate" : "whitespace-normal break-words [overflow-wrap:anywhere] text-foreground")}>
                      {option.label}
                    </span>
                    {option.supportingContent ? (
                      <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
                        {option.supportingContent}
                      </span>
                    ) : null}
                  </span>
                  {option.trailingContent}
                  {option.value === selectedValue && (
                    <CheckIcon aria-hidden="true" className="absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-primary" />
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
        {groups.length === 0 && !loading && !error ? (
          <div
            role="status"
            aria-live="polite"
            className="px-2 py-3 text-xs text-muted-foreground"
          >
            {emptyLabel}
          </div>
        ) : null}
        {inline && !secondary && <div className="mt-1 shrink-0 border-t pt-1">
          <Button ref={secondaryButton} type="button" variant="ghost" disabled={disabled || inline.disabled}
            aria-label={inlineDescription} onClick={() => showPane("secondary")}
            className="h-9 w-full justify-start gap-2 rounded-lg px-2.5 text-[13px] font-normal [@media(pointer:coarse)]:min-h-10">
            {inline.icon}
            <span className="shrink-0">{secondaryChoice?.label}</span>
            <span className="ms-auto min-w-0 truncate text-muted-foreground" title={secondaryLabel}>{secondaryLabel}</span>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          </Button>
        </div>}
        </>}
      </PopoverContent>
    </Popover>
  )
}

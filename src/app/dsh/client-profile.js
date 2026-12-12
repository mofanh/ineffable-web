import { installIconSprite } from "@deepseek-ai/dsh-client-ui-theme/src/client/icon-sprite.ts"
import { Context } from "@deepseek-ai/cordis"
import { resolveSlotLabel } from "@deepseek-ai/dsh-client-ui-slots"
import { SlotRegistry } from "@deepseek-ai/dsh-client-ui-renderer/src/client/registry.ts"
import { createSlotRenderer } from "@deepseek-ai/dsh-client-ui-renderer/src/client/scoped-slots.tsx"
import { apply as installResources } from "@deepseek-ai/dsh-client-resources/src/client/index.ts"
import { AppFrame } from "@deepseek-ai/dsh-client-ui-layout/src/client/AppFrame.tsx"
import { createLayoutStore } from "@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts"
import { computeColumns, RIGHTBAR_DEFAULT_RATIO, SIDEBAR_AUTO_COLLAPSE, SIDEBAR_DEFAULT, SIDEBAR_DRAWER_BREAKPOINT, SIDEBAR_COLLAPSED } from "@deepseek-ai/dsh-client-ui-layout/src/client/columns.ts"
import { ConversationViewSeat, MainSeat, RightbarSeat, SidebarSeat } from "./frame-seats"
import { installWorkspaceTabs } from "./workspace-tabs"
import { i18n } from "@/lib/i18n/i18n"

function installFrame(ctx, slots) {
  installIconSprite(ctx, undefined)
  const handle = createLayoutStore()
  const instance = handle.create()
  const store = { ...handle, create: () => instance }
  const listeners = new Set()
  let sessions = { byId: {} }
  const absent = { key: undefined, hooks: {}, keyedHooks: {}, props: {} }
  let binding = absent
  const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener) }
  slots.installScope("session", {
    renderArea: (scope, { children, empty }) => scope.key === undefined ? empty?.() ?? null : children,
    current: { getSnapshot: () => binding, subscribe },
    bindingSource: target => ({ getSnapshot: () => target && (target.id ?? target) === binding.key ? binding : absent, subscribe }),
  })
  let locale = { revision: 0 }
  const onLanguage = () => { locale = { revision: locale.revision + 1 } }
  i18n.on("languageChanged", onLanguage)
  slots.installLocale({
    bind: () => (key, options) => i18n.t(key, options),
    getSnapshot: () => locale,
    subscribe: listener => { i18n.on("languageChanged", listener); return () => i18n.off("languageChanged", listener) },
  })
  const posture = window.matchMedia("(device-posture: folded) and (orientation: landscape)")
  const foldedLandscape = {
    getSnapshot: () => posture.matches,
    subscribe: listener => { posture.addEventListener("change", listener); return () => posture.removeEventListener("change", listener) },
  }
  slots.provideRoot({ hooks: {
    panelInfo: { getSnapshot: () => instance.getSnapshot().panelInfo, subscribe: instance.subscribe },
    sessions: { getSnapshot: () => sessions, subscribe },
  } })
  slots.register({
    name: "root", locale: "common", store,
    children: {
      sidebar: { kind: "single", scope: "root" }, main: { kind: "keyed", scope: "root" },
      rightbar: { kind: "single", scope: "root" }, "shell.bottom": { kind: "single", scope: "root" },
      "shell.overlay": { kind: "list", scope: "root" }, "shell.leading": { kind: "single", scope: "root" },
    },
    inject: () => ({ hooks: { foldedLandscape } }),
  }, AppFrame)
  slots.register({ name: "sidebar" }, SidebarSeat)
  slots.register({ name: "main", key: "conversation", children: { "conversation.view": { kind: "list", scope: "session" }, "conversation.session.panel.section": { kind: "list", scope: "session" }, "plugins.item": { kind: "list", scope: "root" } } }, MainSeat)
  for (const [order, id] of ["chat", "trajectory"].entries()) slots.register({ name: "conversation.view", id, order }, ConversationViewSeat)
  for (const [order,id] of ["environment","children","commands","mailboxes"].entries()) slots.register({name:"conversation.session.panel.section",id,order},ConversationViewSeat)
  // The authenticated package catalog supplies the rows, including native settings.
  slots.register({ name: "plugins.item", id: "catalog", order: 0 }, ConversationViewSeat)
  slots.register({ name: "rightbar" }, RightbarSeat)
  const readExtraViews = () => slots.entriesOfSlot("conversation.view").flatMap(({ options }) => {
    const { id } = options
    const label = resolveSlotLabel(options.label)
    return id && label && id !== "chat" && id !== "trajectory" ? [{ id, label }] : []
  })
  let extraViews = readExtraViews()
  const viewListeners = new Set()
  const updateViews = () => {
    extraViews = readExtraViews()
    for (const listener of viewListeners) listener()
  }
  const disposeViews = slots.subscribe("conversation.view", updateViews)
  i18n.on("languageChanged", updateViews)
  const root = slots.renderSlot("root", {})
  return {
    root, subscribe: instance.subscribe, getSnapshot: () => instance.getSnapshot().layoutInfo,
    extraViews: {
      getSnapshot: () => extraViews,
      subscribe(listener) { viewListeners.add(listener); return () => viewListeners.delete(listener) },
    },
    geometry(info) {
      const width = info.viewportWidth
      const narrow = width < SIDEBAR_AUTO_COLLAPSE
      const drawer = width < SIDEBAR_DRAWER_BREAKPOINT
      const open = narrow ? info.narrowExpanded : info.sidebar > 0
      const preferred = info.rightbar ?? width * RIGHTBAR_DEFAULT_RATIO
      const cols = computeColumns(width, !info.rightbarShown && narrow || !open ? 0 : info.sidebar || SIDEBAR_DEFAULT,
        preferred, drawer ? 0 : SIDEBAR_COLLAPSED, posture.matches && !drawer)
      return { width, open, drawer, columns: cols }
    },
    toggleSidebar: instance.actions.toggleSidebar,
    showRightbar(open, fullscreen) {
      if (open) instance.actions.openRightbar(!fullscreen, fullscreen)
      else instance.actions.closeRightbar()
    },
    selectSession(id, title) {
      if (id !== binding.key) binding = id ? { ...absent, key: id, ctx } : absent
      sessions = { byId: id ? { [id]: { id, title, retainedBy: { mainView: 1 } } } : {} }
      for (const listener of listeners) listener()
    },
    dispose() {
      disposeViews()
      viewListeners.clear()
      i18n.off("languageChanged", updateViews)
      i18n.off("languageChanged", onLanguage)
    },
  }
}

export function createClientProfile() {
  const ctx = new Context()
  const slots = new SlotRegistry(ctx)
  slots.install(createSlotRenderer())
  installResources(ctx)
  const tabs = installWorkspaceTabs(ctx)
  const frame = installFrame(ctx, slots)
  return { resources: ctx.resources, frame, tabs, dispose() { tabs.dispose(); frame.dispose(); return ctx.fiber.dispose() } }
}

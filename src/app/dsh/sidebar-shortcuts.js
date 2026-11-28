const commands = {
  "sidebar.left.toggle": ["B", "alt"],
  "session.new": ["N", "alt"],
  "session.search": ["K", "alt"],
  "workspace.add": ["O", "alt"],
  "workspace.files": ["P", "alt"],
  "session.rename": ["G", "alt"],
  "session.archive": ["A", "alt"],
  "session.toggleRead": ["U", "shift"],
  "session.fork": ["F", "shift"],
}

function usesMeta() {
  return /Mac|iPhone|iPad/.test(navigator.platform)
}

export function sidebarShortcut(id) {
  const [key, modifier] = commands[id]
  const mac = usesMeta()
  return {
    id,
    aria: [mac ? "Meta" : "Control", modifier === "shift" ? "Shift" : "Alt", key].join("+"),
    keys: [mac ? "⌘" : "Ctrl", modifier === "shift" ? (mac ? "⇧" : "Shift") : (mac ? "⌥" : "Alt"), key],
  }
}

export function matchSidebarShortcut(event, allowed) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return null
  const mac = usesMeta()
  if (event.metaKey !== mac || event.ctrlKey === mac) return null
  const command = allowed.find(id => {
    const [key, modifier] = commands[id]
    return event.code === "Key" + key && event.shiftKey === (modifier === "shift") && event.altKey === (modifier === "alt")
  })
  if (!command) return null
  const overlays = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="dialog"][data-state="open"], [role="alertdialog"], [role="menu"], [role="listbox"]')
  if (Array.from(overlays).some(element => element.dataset.shortcutModal !== "sidebar" && element.getClientRects().length > 0)) return null
  return command
}

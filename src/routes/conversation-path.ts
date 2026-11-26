export const chatEntry = "/chat"
export const draftPath = "/chat/new"

export function conversationPath(id: string | null) {
  return id ? chatEntry + "/" + encodeURIComponent(id) : draftPath
}

export function conversationIdFromPath(path: string) {
  const match = /^\/chat\/([\w-]{1,128})\/?$/.exec(path)
  return match && match[1] !== "new" ? match[1] : null
}

export function isConversationPath(path: string) {
  return path === chatEntry || path === draftPath || conversationIdFromPath(path) !== null
}

export function captureConversationNavigation() {
  const address = window.location.href
  const entry = window.history.state?.key
  return () => window.location.href === address && window.history.state?.key === entry
}

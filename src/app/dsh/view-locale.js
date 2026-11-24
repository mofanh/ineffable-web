export function viewLocale(language, zh, en) {
  const dictionary = language.startsWith("zh") ? zh : en
  return (key, values = {}) => (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match)
}

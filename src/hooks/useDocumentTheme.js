import { useSyncExternalStore } from 'react'

/**
 * Tema aplicado al documento (`<html data-theme>`). El script de index.html
 * lo fija antes del primer paint y ThemeProvider lo actualiza; este hook solo
 * lo lee, así que funciona también fuera del provider (stories, tests).
 */
function subscribe(onChange) {
  if (typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}

function getSnapshot() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

function getServerSnapshot() {
  return 'dark'
}

export function useDocumentTheme() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

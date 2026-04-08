import { useEffect } from 'react'

type WindowEventMap_ = WindowEventMap

export function useWindowEvent<K extends keyof WindowEventMap_>(
  event: K,
  handler: (e: WindowEventMap_[K]) => void,
  enabled: boolean = true,
  options?: boolean | AddEventListenerOptions,
): void {
  useEffect(() => {
    if (!enabled) return
    window.addEventListener(event, handler, options)
    return () => window.removeEventListener(event, handler, options)
  }, [event, handler, enabled, options])
}

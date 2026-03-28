import { useRef, useCallback } from 'react'

/** Calculates fixed dropdown position from a trigger element's bounding rect. */
export function useDropdownPosition(orientation: 'horizontal' | 'vertical') {
  const triggerRef = useRef<HTMLDivElement>(null)

  const getDropdownStyle = useCallback((): React.CSSProperties => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return { position: 'fixed' }

    if (orientation === 'horizontal') {
      return {
        position: 'fixed',
        left: rect.left,
        bottom: window.innerHeight - rect.top + 8,
        zIndex: 60,
      }
    }
    return {
      position: 'fixed',
      left: rect.right + 8,
      top: rect.top,
      zIndex: 60,
    }
  }, [orientation])

  return { triggerRef, getDropdownStyle }
}

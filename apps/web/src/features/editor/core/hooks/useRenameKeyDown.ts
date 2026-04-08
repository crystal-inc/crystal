import { useCallback } from 'react'

export function useRenameKeyDown(onCommit: () => void, onCancel: () => void) {
  return useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        onCommit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      }
    },
    [onCommit, onCancel],
  )
}

import type { ReactNode } from 'react'

export function EditorTopBar({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0">{children}</div>
}

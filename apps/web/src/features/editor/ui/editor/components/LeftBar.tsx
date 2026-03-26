import type { ReactNode } from 'react'

export function EditorLeftBar({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0">{children}</div>
}

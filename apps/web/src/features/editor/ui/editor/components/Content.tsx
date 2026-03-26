import type { ReactNode } from 'react'

export function EditorContent({ children }: { children: ReactNode }) {
  return <div className="flex flex-1">{children}</div>
}

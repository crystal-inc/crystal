import type { ReactNode } from 'react'

/** Flex-1 main content area holding canvas and side panels. */
export function EditorContent({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1">{children}</div>
}

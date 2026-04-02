import type { ReactNode } from 'react'

const isMac = navigator.platform.startsWith('Mac')

/** Full viewport flex container. Includes macOS drag region. */
export function EditorShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-screen flex-col overflow-hidden">
      {isMac && (
        <div
          className="absolute top-0 z-10 h-8 w-full shrink-0"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      {children}
    </div>
  )
}

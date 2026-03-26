const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent)

const KEY_SYMBOLS: Record<string, string> = {
  ctrl: isMac ? '\u2318' : 'Ctrl',
  shift: '\u21E7',
  alt: isMac ? '\u2325' : 'Alt',
}

function formatKey(key: string): string {
  return KEY_SYMBOLS[key.toLowerCase()] ?? key.toUpperCase()
}

interface ShortcutBadgeProps {
  keys: string[]
  active?: boolean
}

export function ToolbarShortcutBadge({ keys, active }: ShortcutBadgeProps) {
  return (
    <span
      className={`text-xs ml-auto flex items-center gap-0.5 ${active ? 'opacity-60' : 'text-foreground-muted'}`}
    >
      {keys.map((key) => (
        <kbd key={key} className="font-sans">
          {formatKey(key)}
        </kbd>
      ))}
    </span>
  )
}

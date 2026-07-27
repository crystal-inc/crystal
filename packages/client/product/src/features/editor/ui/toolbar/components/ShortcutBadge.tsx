import { ALT_KEY_SYMBOL, MOD_KEY_SYMBOL } from '@/shared/utils/keyboard'

const KEY_SYMBOLS: Record<string, string> = {
  ctrl: MOD_KEY_SYMBOL,
  shift: '⇧',
  alt: ALT_KEY_SYMBOL,
}

function formatKey(key: string): string {
  return KEY_SYMBOLS[key.toLowerCase()] ?? key.toUpperCase()
}

interface ShortcutBadgeProps {
  keys: string[]
  active?: boolean
}

/** Displays keyboard shortcut keys with platform-aware symbols. */
export function ToolbarShortcutBadge({ keys, active }: ShortcutBadgeProps) {
  return (
    <span
      className={`text-section-label ml-auto flex items-center gap-0.5 ${active ? 'opacity-60' : 'text-foreground-muted'}`}
    >
      {keys.map((key) => (
        <kbd key={key} className="font-sans">
          {formatKey(key)}
        </kbd>
      ))}
    </span>
  )
}

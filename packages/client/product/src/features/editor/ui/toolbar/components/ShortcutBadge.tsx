import { formatShortcutKeys } from '@/shared/utils/keyboard'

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
          {formatShortcutKeys([key])}
        </kbd>
      ))}
    </span>
  )
}

import { formatShortcutKeys } from '@/shared/utils/keyboard'

interface ShortcutBadgeProps {
  keys: string[]
  active?: boolean
}

/** Displays keyboard shortcut keys with platform-aware symbols. */
export function ToolbarShortcutBadge({ keys, active }: ShortcutBadgeProps) {
  return (
    <span
      className={`ml-auto flex items-center gap-0.5 text-caption text-app-label-muted ${active ? 'opacity-80' : ''}`}
    >
      {keys.map((key) => (
        <kbd key={key} className="font-sans">
          {formatShortcutKeys([key])}
        </kbd>
      ))}
    </span>
  )
}

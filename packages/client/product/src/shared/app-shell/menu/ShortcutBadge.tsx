import { formatShortcutKeys } from '@/shared/utils/keyboard';

interface ShortcutBadgeProps {
  keys: string[];
  active?: boolean;
}

/** Platform-aware shortcut hint shared by toolbar dropdowns and context menus. */
export function MenuShortcutBadge({ keys, active }: ShortcutBadgeProps) {
  return (
    <span
      className={`ml-auto flex items-center gap-0.5 text-caption text-app-label-muted ${active ? 'opacity-80' : ''}`}
    >
      {keys.map((key) => (
        <kbd key={key} className='font-sans'>
          {formatShortcutKeys([key])}
        </kbd>
      ))}
    </span>
  );
}

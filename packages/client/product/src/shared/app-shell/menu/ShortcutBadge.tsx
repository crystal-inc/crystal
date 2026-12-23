import { formatShortcutKeys } from '@/shared/utils/keyboard';

/** Platform-aware shortcut hint at the end of a menu's row. */
export function MenuShortcutBadge({ keys }: { keys: string[] }) {
  return (
    <span className='flex items-center gap-0.5'>
      {keys.map((key) => (
        <kbd key={key} className='font-sans'>
          {formatShortcutKeys([key])}
        </kbd>
      ))}
    </span>
  );
}

import type { CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The marker for a provider or conversation model that needs the user's action: 6 px, round, in
 * `--warning`, with a 2 px ring in the colour of the surface it sits on (`ring`, a CSS variable
 * name). The parent places it: the picker trigger's icon and the rail's tiles both use it.
 */
export function PickerWarningDot({
  ring,
  className,
}: Readonly<{ ring: `--${string}`; className?: string }>) {
  return (
    <span
      aria-hidden='true'
      data-picker-warning-dot=''
      className={cn(
        'size-[6px] rounded-full bg-[var(--warning)] shadow-[0_0_0_2px_var(--picker-warning-ring)]',
        className,
      )}
      style={{ '--picker-warning-ring': `var(${ring})` } as CSSProperties}
    />
  );
}

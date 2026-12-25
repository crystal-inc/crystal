import type { ComponentProps } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '../controls/headerButton';

/** At the end of a heading or a row: adds one more of what it names (`label`). */
export function SidebarPlusButton({
  label,
  'aria-label': name = label,
  ...button
}: { label: string } & Omit<
  ComponentProps<'button'>,
  'type' | 'className' | 'children'
>) {
  return (
    <Tooltip label={label}>
      <button
        type='button'
        aria-label={name}
        className={cn(
          HEADER_ICON_BUTTON_CLASS_NAME,
          'disabled:pointer-events-none disabled:opacity-40',
        )}
        {...button}
      >
        <Plus aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
    </Tooltip>
  );
}

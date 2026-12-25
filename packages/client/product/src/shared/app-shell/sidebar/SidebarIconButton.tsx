import type { ComponentProps } from 'react';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { SIDEBAR_ROW_CLASS_NAME } from './rowStyles';
import type { SidebarIcon } from './SidebarRow';

/** A bare icon as tall as the rows and as wide as the folded column, so it stands in both. */
export function SidebarIconButton({
  icon: Icon,
  label,
  ...button
}: {
  icon: SidebarIcon;
  label: string;
} & Omit<
  ComponentProps<'button'>,
  'aria-label' | 'type' | 'className' | 'children'
>) {
  return (
    <Tooltip label={label} placement='right'>
      <button
        type='button'
        aria-label={label}
        className={cn(SIDEBAR_ROW_CLASS_NAME, 'w-8')}
        {...button}
      >
        <Icon aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
    </Tooltip>
  );
}

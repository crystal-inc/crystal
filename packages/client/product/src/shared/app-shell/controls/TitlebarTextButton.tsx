import type { ComponentProps } from 'react';
import type { IconComponent } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from '../titlebarStyles';

/**
 * A named action at the end of a titlebar: as tall as the tabs across from it and quiet like the
 * ones not open, in full ink only while pointed at or open.
 */
export function TitlebarTextButton({
  icon: Icon,
  className,
  children,
  ...button
}: { icon?: IconComponent } & Omit<ComponentProps<'button'>, 'type'>) {
  return (
    <button
      type='button'
      className={cn(
        TOP_BAR_TEXT_BUTTON_CLASS_NAME,
        'group/action h-[26px] gap-1.5 rounded-[8px] leading-[1.25] font-[420] text-app-label-muted aria-expanded:bg-[var(--editor-list-control)] aria-expanded:text-[var(--editor-list-text)] aria-pressed:bg-[var(--editor-list-control)] aria-pressed:text-[var(--editor-list-text)] disabled:pointer-events-none disabled:opacity-40',
        Icon && 'pl-1.5',
        className,
      )}
      {...button}
    >
      {Icon ? (
        <Icon
          aria-hidden='true'
          size={14}
          strokeWidth={1.5}
          className='text-[var(--page-tab-resource-icon)] transition-colors group-hover/action:text-foreground group-aria-expanded/action:text-foreground group-aria-pressed/action:text-foreground'
        />
      ) : null}
      {children}
    </button>
  );
}

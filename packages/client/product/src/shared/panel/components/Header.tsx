import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

type PanelHeaderProps = Omit<ComponentProps<'div'>, 'title'> & {
  title?: string;
};

/** Panel header with an optional title and action slot. */
export function PanelHeader({
  title,
  children,
  className,
  style,
  ...props
}: PanelHeaderProps) {
  return (
    <div
      {...props}
      className={cn(
        'flex shrink-0 items-center justify-between px-3 py-2',
        className,
      )}
      style={{
        borderBottom: '0.5px solid var(--panel-separator)',
        ...style,
      }}
    >
      {title && (
        <span className='text-section-label font-medium text-foreground'>
          {title}
        </span>
      )}

      <div className='ml-auto flex items-center gap-1'>{children}</div>
    </div>
  );
}

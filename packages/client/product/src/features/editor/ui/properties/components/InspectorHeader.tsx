import type { ReactNode } from 'react';

/**
 * What heads the inspector: a row like its sections' headings (24px, one text
 * size, 14px icons, the actions in the same column), told apart by its ink. Its
 * icon and name keep the 6px a field has between its icon and its value.
 */
export function InspectorHeader({
  icon,
  actions,
  children,
}: {
  /** 14px. */
  icon: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className='flex h-8 shrink-0 items-center gap-1.5 pt-2 pr-3 pl-4'>
      {/* 1px out: the drawing inside an icon's box starts where the titles do. */}
      <span className='-ml-px flex shrink-0 text-app-menu'>{icon}</span>
      <div className='flex min-w-0 flex-1 items-center text-section-label font-medium text-foreground'>
        {children}
      </div>
      {actions ? (
        <div className='flex shrink-0 items-center [&_button]:text-app-menu'>
          {actions}
        </div>
      ) : null}
    </div>
  );
}

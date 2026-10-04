import type { ReactNode } from 'react';

export function SettingsGroup({ children }: { children: ReactNode }) {
  return (
    <div className='overflow-hidden rounded-[12px] border border-[var(--panel-border)] bg-app-surface'>
      {children}
    </div>
  );
}

export function SettingsRow({
  label,
  description,
  children,
}: {
  label: ReactNode;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className='relative flex flex-col gap-4 px-6 py-4 after:absolute after:bottom-0 after:left-6 after:right-6 after:h-px after:bg-[var(--panel-separator)] last:after:hidden sm:flex-row sm:items-center sm:justify-between sm:gap-6'>
      <div className='min-w-0'>
        <div className='text-label font-medium text-foreground'>{label}</div>
        {description ? (
          <p className='mt-1 text-caption text-foreground-muted'>
            {description}
          </p>
        ) : null}
      </div>
      <div className='flex min-w-0 max-w-full flex-wrap items-center gap-3 sm:justify-end'>
        {children}
      </div>
    </div>
  );
}

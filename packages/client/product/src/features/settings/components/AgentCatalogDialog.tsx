import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DashboardDialog,
  DASHBOARD_FIELD_CLASS,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';

export function AgentCatalogDialog({
  agents,
  onClose,
  returnFocus,
}: {
  agents: readonly { name: string; description?: string; row: ReactNode }[];
  onClose(): void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const [search, setSearch] = useState('');
  const searchField = useRef<HTMLInputElement>(null);
  const query = search.trim().toLocaleLowerCase();
  const matches = agents.filter(({ name, description }) =>
    `${name} ${description ?? ''}`.toLocaleLowerCase().includes(query),
  );

  return (
    <DashboardDialog
      title='Browse agents'
      onClose={onClose}
      className='max-h-[min(640px,calc(100dvh-32px))] w-[560px]'
      initialFocus={searchField}
      returnFocus={returnFocus}
    >
      <div className='relative shrink-0'>
        <Search
          aria-hidden='true'
          size={16}
          className='pointer-events-none absolute top-2.5 left-3 text-[var(--dashboard-text-tertiary)]'
        />
        <input
          type='search'
          ref={searchField}
          aria-label='Search agents'
          placeholder='Search agents'
          className={cn(DASHBOARD_FIELD_CLASS, 'pl-9')}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </div>
      <div className='min-h-0 overflow-y-auto overscroll-contain'>
        {matches.length > 0 ? (
          matches.map(({ row }) => row)
        ) : (
          <p
            role='status'
            className='py-6 text-center text-caption text-[var(--dashboard-text-tertiary)]'
          >
            No agents match your search.
          </p>
        )}
      </div>
    </DashboardDialog>
  );
}

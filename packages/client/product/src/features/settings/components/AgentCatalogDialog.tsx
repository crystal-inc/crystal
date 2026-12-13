import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DashboardDialog,
  DASHBOARD_FIELD_CLASS,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';

const RESULTS_FADE_MASK = edgeFadeMask(
  'to bottom',
  'var(--agent-results-fade-top, 0px)',
  'var(--agent-results-fade-bottom, 0px)',
);

function updateResultsFade(viewport: HTMLDivElement) {
  const { scrollTop, scrollHeight, clientHeight } = viewport;
  const maximum = Math.min(20, clientHeight / 2);
  const top = Math.min(maximum, Math.max(0, scrollTop));
  const bottom = Math.min(
    maximum,
    Math.max(0, scrollHeight - clientHeight - scrollTop),
  );
  viewport.style.setProperty('--agent-results-fade-top', `${top}px`);
  viewport.style.setProperty('--agent-results-fade-bottom', `${bottom}px`);
}

function observeResults(viewport: HTMLDivElement | null) {
  const content = viewport?.firstElementChild;
  if (!viewport || !content) return;
  updateResultsFade(viewport);
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => updateResultsFade(viewport));
  observer.observe(viewport);
  observer.observe(content);
  return () => observer.disconnect();
}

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
      className='max-h-[min(640px,calc(100dvh-32px))] w-[700px]'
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
      <div
        ref={observeResults}
        className='min-h-0 overflow-y-auto overscroll-contain'
        style={{
          maskImage: RESULTS_FADE_MASK,
          WebkitMaskImage: RESULTS_FADE_MASK,
        }}
        onScroll={(event) => updateResultsFade(event.currentTarget)}
      >
        <div>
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
      </div>
    </DashboardDialog>
  );
}

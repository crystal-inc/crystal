import type { ReactNode } from 'react';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionError } from '../workspace-collection/CollectionError';
import { DashboardPrompt } from '../shared/prompt/DashboardPrompt';
import { QuickActions } from './components/QuickActions';
import { RecentSection } from './components/RecentSection';

/**
 * The dashboard's home view, one centred column: a prompt that starts a new file with the agent,
 * then one row of what the person was just working on (paged by its arrows) and the ways to start
 * something new. Every band
 * shares the column's edges, so the page reads on one axis. Projects live in the sidebar, which
 * is on every dashboard screen.
 */
export function DashboardPage() {
  const current = useCurrentTeam();
  if (current.isPending)
    return (
      <DashboardFrame>
        <CollectionLoading name='Recents' />
      </DashboardFrame>
    );
  if (current.isError)
    return (
      <DashboardFrame>
        <CollectionError
          title='Recents'
          onRetry={() => void current.refetch()}
        />
      </DashboardFrame>
    );
  return (
    <DashboardFrame>
      <DashboardPrompt />
      <RecentSection teamId={current.data?.id ?? null} />
      <QuickActions />
    </DashboardFrame>
  );
}

function DashboardFrame({ children }: { children: ReactNode }) {
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex w-full min-w-0 max-w-[1120px] flex-col gap-12 px-10 pb-10 pt-12'>
        {children}
      </div>
    </div>
  );
}

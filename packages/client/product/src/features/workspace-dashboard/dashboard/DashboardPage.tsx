import type { ReactNode } from 'react';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionError } from '../workspace-collection/CollectionError';
import { RecentSection } from './components/RecentSection';

/**
 * The dashboard's home view: what the person was just working on, as a grid
 * of workspace cards. It used to also carry a band of project tiles — that
 * job moved to the sidebar, which is on EVERY dashboard screen, so a project
 * is one click away from anywhere instead of only from here.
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
      <p
        aria-label='Recent files location'
        className='text-caption text-foreground-muted'
      >
        {current.data ? teamDisplayName(current.data) : 'Personal Drafts'}
      </p>
      <RecentSection teamId={current.data?.id ?? null} />
    </DashboardFrame>
  );
}

function DashboardFrame({ children }: { children: ReactNode }) {
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='flex min-w-0 flex-col gap-10 px-6 py-6'>{children}</div>
    </div>
  );
}

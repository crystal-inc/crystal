import type { ReactNode } from 'react';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { DashboardSection } from './components/DashboardSection';
import { RecentSection } from './components/RecentSection';

/**
 * The dashboard's home view: what the person was just working on, as a grid
 * of workspace cards. It used to also carry a band of project tiles — that
 * job moved to the sidebar, which is on EVERY dashboard screen, so a project
 * is one click away from anywhere instead of only from here.
 */
export function DashboardPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <DashboardFrame>
        <DashboardSection title='Recents'>
          <CollectionLoading name='Recents' />
        </DashboardSection>
      </DashboardFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <DashboardFrame>
        <CollectionError
          title='the dashboard'
          onRetry={() => void currentTeam.refetch()}
        />
      </DashboardFrame>
    );
  }

  return (
    <DashboardFrame>
      <RecentSection teamId={currentTeam.data.id} />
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

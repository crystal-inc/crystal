import type { ReactNode } from 'react';
import { DashboardPrompt } from '../shared/prompt/DashboardPrompt';
import { QuickActions } from './components/QuickActions';
import { RecentSection } from './components/RecentSection';

/**
 * The dashboard's home view, one centred column: a prompt that starts a new file with the agent,
 * then the ways to start something new and one row of what the person was just working on (paged
 * by its arrows). Every band shares the column's edges and one gap, so the page reads on one axis.
 * Projects live in the sidebar, which is on every dashboard screen.
 */
export function DashboardPage() {
  return (
    <DashboardFrame>
      <DashboardPrompt />
      <QuickActions />
      <RecentSection />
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

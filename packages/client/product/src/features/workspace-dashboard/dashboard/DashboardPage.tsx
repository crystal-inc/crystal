import type { ReactNode } from 'react';
import { DashboardPrompt } from '../shared/prompt/DashboardPrompt';
import { QuickActions } from './components/QuickActions';
import { RecentSection } from './components/RecentSection';

/**
 * The dashboard's home view, one centred column: a prompt that starts a new file with the agent,
 * the other ways to start one right under it, and one row of what the person was just working on
 * (paged by its arrows). What starts something is one block and the files another, twice as far
 * apart as the sidebar's groups, and both share the column's edges. The page stands in the
 * window's middle; one with no room scrolls.
 * Projects live in the sidebar, which is on every dashboard screen.
 */
export function DashboardPage() {
  return (
    <DashboardFrame>
      <div className='flex min-w-0 flex-col gap-3'>
        <DashboardPrompt />
        <QuickActions />
      </div>
      <RecentSection />
    </DashboardFrame>
  );
}

function DashboardFrame({ children }: { children: ReactNode }) {
  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
      {/* A little less above than below, which is where the page looks centred. */}
      <div className='m-auto flex w-full min-w-0 max-w-[880px] shrink-0 flex-col gap-14 px-5 pt-7 pb-14'>
        {children}
      </div>
    </div>
  );
}

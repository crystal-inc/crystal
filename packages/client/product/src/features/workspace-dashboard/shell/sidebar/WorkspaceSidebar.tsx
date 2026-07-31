import { AppShell } from '@/shared/app-shell';
import { AiHistoryPanel } from '../../ai-history/AiHistoryPanel';
import { PersonalNavigation } from './PersonalNavigation';
import { SidebarProfile } from './SidebarProfile';
import { TeamNavigation } from './TeamNavigation';

export function WorkspaceSidebar() {
  return (
    <div className='flex h-full min-h-0 flex-col'>
      <AppShell.LeftPanel.Titlebar />
      <SidebarProfile />
      <PersonalNavigation />
      <TeamNavigation />
      <AiHistoryPanel />
    </div>
  );
}

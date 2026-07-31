import { AppShell } from '@/shared/app-shell';
import { PersonalNavigation } from './PersonalNavigation';
import { SidebarProfile } from './SidebarProfile';
import { TeamNavigation } from './TeamNavigation';

export function WorkspaceSidebar() {
  return (
    <div className='flex h-full min-h-0 flex-col'>
      <AppShell.LeftPanel.Titlebar />
      <AppShell.Menu.Container className='min-h-0 flex-1'>
        <SidebarProfile />
        <PersonalNavigation />
        <TeamNavigation />
      </AppShell.Menu.Container>
    </div>
  );
}

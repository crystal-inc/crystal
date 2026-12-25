import { Home } from '@repo/ui-kit/icons';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';

/** Leaves the file for the dashboard. */
export function HomeRow({ onClick }: { onClick: () => void }) {
  return (
    <SidebarRow
      icon={Home}
      label='Home'
      aria-label='Go to dashboard'
      onClick={onClick}
    />
  );
}

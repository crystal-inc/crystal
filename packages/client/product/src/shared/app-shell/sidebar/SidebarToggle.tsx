import { SidebarLeft } from '@repo/ui-kit/icons';
import { useSidebar } from './SidebarContext';
import { SidebarIconButton } from './SidebarIconButton';

/** Folds the sidebar to its icons and back. */
export function SidebarToggle() {
  const { id, open, setOpen } = useSidebar();
  return (
    <SidebarIconButton
      icon={SidebarLeft}
      label={open ? 'Collapse sidebar' : 'Expand sidebar'}
      aria-expanded={open}
      aria-controls={id}
      onClick={() => setOpen?.(!open)}
    />
  );
}

import { usePrimaryNav } from './PrimaryNavContext';
import {
  SIDEBAR_VIEWS,
  SIDEBAR_TABPANEL_ID,
  sidebarTabId,
} from './sidebarViews';
import { PanelCard } from './PanelCard';
import { TitlebarControls } from './shell/TitlebarControls';

/**
 * The main left panel. The titlebar controls (sidebar toggle + history) ride on
 * the titlebar band at the top; below them the content swaps wholesale by the
 * active view (File / Marketplace / Variables / Plugins). Collapsing hides this
 * whole cluster and floats the SAME controls over the shell instead.
 */
export function Sidebar() {
  const { view } = usePrimaryNav();

  const active = SIDEBAR_VIEWS.find((v) => v.key === view) ?? SIDEBAR_VIEWS[0];
  const ActiveView = active.View;

  return (
    <PanelCard className='flex flex-col flex-1 min-h-0'>
      <TitlebarControls position='absolute' />

      <div
        role='tabpanel'
        id={SIDEBAR_TABPANEL_ID}
        aria-labelledby={sidebarTabId(active.key)}
        tabIndex={0}
        className='flex flex-col flex-1 min-h-0'
      >
        <ActiveView />
      </div>
    </PanelCard>
  );
}

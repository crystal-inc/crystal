import { usePrimaryNav } from './PrimaryNavContext';
import {
  SIDEBAR_VIEWS,
  SIDEBAR_TABPANEL_ID,
  sidebarTabId,
} from './sidebarViews';
import { Panel } from '@/shared/panel';

/**
 * The main left-panel content, which swaps wholesale by the active view
 * (File / Marketplace / Variables / Plugins). The owning layout composes the
 * shared titlebar before this content.
 */
export function Sidebar() {
  const { view } = usePrimaryNav();

  const active = SIDEBAR_VIEWS.find((v) => v.key === view) ?? SIDEBAR_VIEWS[0];
  const ActiveView = active.View;

  return (
    <Panel.Content>
      <div
        role='tabpanel'
        id={SIDEBAR_TABPANEL_ID}
        aria-labelledby={sidebarTabId(active.key)}
        tabIndex={0}
        className='flex flex-col flex-1 min-h-0'
      >
        <ActiveView />
      </div>
    </Panel.Content>
  );
}

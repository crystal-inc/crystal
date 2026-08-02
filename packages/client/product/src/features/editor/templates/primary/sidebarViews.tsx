/* eslint-disable react-refresh/only-export-components --
 * This is the left-panel view REGISTRY, not a hot-reloadable component module:
 * the view components are referenced from an exported data structure
 * (`SIDEBAR_VIEWS`) alongside the `SidebarView` type + id helpers, so Fast Refresh
 * can't isolate them. Co-locating them is the single source of truth the rest
 * of the nav derives from. */
import { useRef, type ComponentType } from 'react';
import { Bookshelf, Component, File, Puzzle } from '@repo/ui-kit/icons';
import { useMountEffect } from '@repo/shared/react';
import { VariablesView } from '@/features/variables/panel';
import { PluginsView } from '@/features/plugin-host/ui/PluginsView';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { useVariablesSurface } from '@/features/variables/shared/hooks';
import { usePrimaryNav } from './PrimaryNavContext';
import { SidebarHomeView } from './SidebarHomeView';

/** File view — chats and layers share the persistent workspace sidebar. */
function FileView() {
  return <SidebarHomeView />;
}

/** Marketplace view — placeholder until the marketplace ships. */
function MarketplaceView() {
  return (
    <div className='flex flex-1 min-h-0 items-center justify-center p-6'>
      <span className='text-label text-foreground-muted'>
        Marketplace — coming soon
      </span>
    </div>
  );
}

/** Variables view — the full in-panel variable list + beside-panel edit. */
function VariablesPanelView() {
  const popoutRef = useRef<HTMLDivElement>(null);
  const { toggle } = useVariableManagerVisibility();
  const { setView } = usePrimaryNav();
  const { surface, setSurface } = useVariablesSurface();

  // Re-entering the Variables view restores the last-used surface: if the user
  // left it popped out, reopen the manager (the panel still renders beneath it).
  // Mount-only — opening the manager never writes the surface, so there's no
  // loop with the pop-out / close handlers that do.
  useMountEffect(() => {
    if (surface === 'manager') toggle(popoutRef);
  });

  return (
    <div ref={popoutRef} className='flex-1 min-h-0 overflow-y-auto'>
      <VariablesView
        onClose={() => setView('file')}
        onPopOut={() => {
          toggle(popoutRef);
          setSurface('manager');
        }}
      />
    </div>
  );
}

/**
 * Single source of truth for the sidebar's views. The `SidebarView` union, the
 * sidebar's active-view lookup and the top bar's resource chips all derive from
 * this one array — adding a view is a single entry here, no three-site drift.
 */
export const SIDEBAR_VIEWS = [
  { key: 'file', label: 'File', Icon: File, View: FileView },
  { key: 'assets', label: 'Assets', Icon: Component, View: MarketplaceView },
  {
    key: 'variables',
    label: 'Variables',
    Icon: Bookshelf,
    View: VariablesPanelView,
  },
  { key: 'plugins', label: 'Plugins', Icon: Puzzle, View: PluginsView },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  Icon: ComponentType<{ size?: number }>;
  View: ComponentType;
}>;

/** The set of left-panel views, derived from the registry. */
export type SidebarView = (typeof SIDEBAR_VIEWS)[number]['key'];

/** Which views the top bar surfaces as resource chips, in display order.
 *  `file` is the panel's default view and has no chip. Labels and icons come
 *  from `SIDEBAR_VIEWS` — this array only decides presence and order, so the two
 *  surfaces can't drift apart. */
const TOP_BAR_VIEW_ORDER = ['variables', 'assets', 'plugins'] as const;

export const TOP_BAR_VIEWS = TOP_BAR_VIEW_ORDER.map((key) => {
  const view = SIDEBAR_VIEWS.find((candidate) => candidate.key === key);
  if (!view) throw new Error(`Unknown top-bar view "${key}"`);
  return view;
});

/** DOM id of a view's tab button — links the tab to its panel via aria. */
export const sidebarTabId = (key: SidebarView) => `left-tab-${key}`;

/** DOM id of the single shared tabpanel the active view renders into. */
export const SIDEBAR_TABPANEL_ID = 'left-view-panel';

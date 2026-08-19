/* eslint-disable react-refresh/only-export-components --
 * This is the left-panel view REGISTRY, not a hot-reloadable component module:
 * the view components are referenced from an exported data structure
 * (`SIDEBAR_VIEWS`) alongside the `SidebarView` type + id helpers, so Fast Refresh
 * can't isolate them. Co-locating them is the single source of truth the rest
 * of the nav derives from. */
import { useRef, type ComponentType } from 'react';
import { Bookshelf, File } from '@repo/ui-kit/icons';
import { useMountEffect } from '@repo/shared/react';
import { VariablesView } from '@/features/variables/panel';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { useVariablesSurface } from '@/features/variables/shared/hooks';
import { usePrimaryNav } from './PrimaryNavContext';
import { SidebarHomeView } from './SidebarHomeView';

/** File view — chats and layers share the persistent workspace sidebar. */
function FileView() {
  return <SidebarHomeView />;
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
 * Single source of truth for the LEFT PANEL's views — the panel `Sidebar.tsx`
 * renders. The `SidebarView` union, that panel's active-view lookup and the top
 * bar's resource chips all derive from this one array, so a view that belongs
 * to the panel is one entry here rather than three sites drifting.
 *
 * WHAT IT DOES NOT DO: put a view in front of a person. `Sidebar.tsx` is its
 * only renderer, and `PrimaryLayout` — the layout the application actually
 * mounts — renders `SidebarHomeView` directly instead. So registering a feature
 * here does NOT make it reachable. Canvas sync is deliberately absent: it is
 * mounted in the work space by `Layout.tsx`, which is a surface the shipped app
 * really renders, and `EditorWorkSpace.dom.test.tsx` walks the route to it.
 */
export const SIDEBAR_VIEWS = [
  { key: 'file', label: 'File', Icon: File, View: FileView },
  {
    key: 'variables',
    label: 'Variables',
    Icon: Bookshelf,
    View: VariablesPanelView,
  },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  Icon: ComponentType<{ size?: number }>;
  View: ComponentType;
}>;

/** The set of left-panel views, derived from the registry. */
export type SidebarView = (typeof SIDEBAR_VIEWS)[number]['key'];

function viewsInOrder(keys: readonly SidebarView[]) {
  return keys.map((key) => {
    const view = SIDEBAR_VIEWS.find((candidate) => candidate.key === key);
    if (!view) throw new Error(`Unknown view "${key}"`);
    return view;
  });
}

/**
 * Which views the File view lists as nav entries inside the left panel, in
 * display order.
 *
 * These are the workspace's own contents, so they belong in the panel that
 * shows contents rather than in the window chrome — switching to Variables
 * replaces what the panel is showing, which is a panel-level move, not a
 * window-level one.
 */
const PANEL_NAV_VIEW_ORDER = ['variables'] as const;

export const PANEL_NAV_VIEWS = viewsInOrder(PANEL_NAV_VIEW_ORDER);

/** Which views the top bar surfaces as resource chips, in display order.
 *  `file` is the panel's default view and has no chip. Labels and icons come
 *  from `SIDEBAR_VIEWS` — these arrays only decide presence and order, so the
 *  surfaces can't drift apart.
 *
 *  Empty for now: the panel's own nav carries every shipped view. The chip
 *  cluster stays wired so a future window-level view is one key here. */
const TOP_BAR_VIEW_ORDER = [] as const satisfies readonly SidebarView[];

export const TOP_BAR_VIEWS = viewsInOrder(TOP_BAR_VIEW_ORDER);

/** DOM id of a view's tab button — links the tab to its panel via aria. */
export const sidebarTabId = (key: SidebarView) => `left-tab-${key}`;

/** DOM id of the single shared tabpanel the active view renders into. */
export const SIDEBAR_TABPANEL_ID = 'left-view-panel';

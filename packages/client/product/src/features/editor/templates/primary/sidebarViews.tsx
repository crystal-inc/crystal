import { type ComponentType } from 'react';
import { File } from '@repo/ui-kit/icons';
import { SidebarHomeView } from './SidebarHomeView';

/** File view — chats and layers share the persistent workspace sidebar. */
function FileView() {
  return <SidebarHomeView />;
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
 * Empty: Tokens is not a panel view. It is the work space's own region, opened
 * by the workspace-actions button, so routing to it through this registry
 * would be a second way in.
 */
const PANEL_NAV_VIEW_ORDER = [] as const satisfies readonly SidebarView[];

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

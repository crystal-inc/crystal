/* eslint-disable react-refresh/only-export-components --
 * This is the left-panel view REGISTRY, not a hot-reloadable component module:
 * the view components are referenced from an exported data structure
 * (`SIDEBAR_VIEWS`) alongside the `SidebarView` type + id helpers, so Fast Refresh
 * can't isolate them. Co-locating them is the single source of truth the rest
 * of the nav derives from. */
import { type ComponentType } from 'react';
import { Bookshelf, File } from '@repo/ui-kit/icons';
import { VariablesView } from '@/features/variables/panel';
import { usePrimaryNav } from './PrimaryNavContext';
import { SidebarHomeView } from './SidebarHomeView';
import { useWorkSpace } from './WorkSpaceContext';

/** File view — chats and layers share the persistent workspace sidebar. */
function FileView() {
  return <SidebarHomeView />;
}

/** Tokens view — the basic left panel, plus its route to the advanced one. */
function VariablesPanelView() {
  const { setView } = usePrimaryNav();
  const workSpace = useWorkSpace();
  // §10.5 keeps ONE advanced surface, and it is the docked workbench — so this
  // control opens THAT rather than a second, floating copy of it. It states an
  // outcome, so it is idempotent: `showVariables` is a toggle, which is right
  // for the workspace-actions button that owns it and wrong here.
  const managerShowing = workSpace.open && workSpace.view.kind === 'variables';

  return (
    <div className='flex-1 min-h-0 overflow-y-auto'>
      <VariablesView
        onClose={() => setView('file')}
        onPopOut={() => {
          if (!managerShowing) workSpace.showVariables();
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

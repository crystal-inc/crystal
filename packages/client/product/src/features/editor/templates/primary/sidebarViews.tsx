import { type ComponentType } from 'react';
import { Code, File, Puzzle } from '@repo/ui-kit/icons';
import { CodeView } from '@/features/code-link/ui/CodeView';
import { PluginsView } from '@/features/plugin-host/ui/PluginsView';
import { SidebarHomeView } from './SidebarHomeView';

/** File view: canvas actions and layers. */
function FileView() {
  return <SidebarHomeView />;
}

/**
 * Single source of truth for the sidebar's views. The `SidebarView` union, the
 * sidebar's active-view lookup and the top bar's resource chips all derive from
 * this one array: adding a view is a single entry here, no three-site drift.
 */
export const SIDEBAR_VIEWS = [
  { key: 'file', label: 'File', Icon: File, View: FileView },
  { key: 'plugins', label: 'Plugins', Icon: Puzzle, View: PluginsView },
  { key: 'code', label: 'Code', Icon: Code, View: CodeView },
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

/** Which views the top bar surfaces as resource chips, in display order.
 *  `file` is the panel's default view and has no chip. Labels and icons come
 *  from `SIDEBAR_VIEWS`. These arrays only decide presence and order, so the
 *  surfaces can't drift apart.
 *
 *  Code: the file's code projects and how they compare with the canvas. */
const TOP_BAR_VIEW_ORDER = ['code'] as const satisfies readonly SidebarView[];

export const TOP_BAR_VIEWS = viewsInOrder(TOP_BAR_VIEW_ORDER);

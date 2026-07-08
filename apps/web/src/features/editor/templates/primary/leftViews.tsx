/* eslint-disable react-refresh/only-export-components --
 * This is the left-panel view REGISTRY, not a hot-reloadable component module:
 * the view components are referenced from an exported data structure
 * (`LEFT_VIEWS`) alongside the `LeftView` type + id helpers, so Fast Refresh
 * can't isolate them. Co-locating them is the single source of truth the rest
 * of the nav derives from. */
import { useRef, type ComponentType } from 'react';
import { Braces, Component, File, Puzzle } from 'lucide-react';
import { useMountEffect } from '@repo/shared/react';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Layers } from '@/features/editor/ui/layers';
import { VariablesView } from '@/features/variables/panel';
import { PluginsView } from '@/features/plugin-host/ui/PluginsView';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { useVariablesSurface } from '@/features/variables/shared/hooks';
import { usePrimaryNav } from './PrimaryNavContext';

/** File view — Pages + Layers, the editor's default content. */
function FileView() {
  return (
    <Layers.Provider>
      <ScrollArea className='flex-1 min-h-0'>
        <Section
          label='Pages'
          action={<Layers.AddPageButton />}
          bodyClassName='pb-3'
        >
          <Layers.Pages />
        </Section>

        <Section label='Layers' bodyClassName='pb-3'>
          <Layers.Tree />
        </Section>
      </ScrollArea>
    </Layers.Provider>
  );
}

/** Assets view — placeholder until the assets browser ships. */
function AssetsView() {
  return (
    <div className='flex flex-1 min-h-0 items-center justify-center p-6'>
      <span className='text-[11px] text-foreground-muted'>
        Assets — coming soon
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
 * Single source of truth for the left panel's views. The rail's tablist, the
 * `LeftView` union, and the panel's active-view lookup all derive from this one
 * array — adding a view is a single entry here, no three-site drift.
 */
export const LEFT_VIEWS = [
  { key: 'file', label: 'File', Icon: File, View: FileView },
  { key: 'assets', label: 'Assets', Icon: Component, View: AssetsView },
  { key: 'variables', label: 'Variables', Icon: Braces, View: VariablesPanelView },
  { key: 'plugins', label: 'Plugins', Icon: Puzzle, View: PluginsView },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  Icon: ComponentType<{ size?: number }>;
  View: ComponentType;
}>;

/** The set of left-panel views, derived from the registry. */
export type LeftView = (typeof LEFT_VIEWS)[number]['key'];

/** DOM id of a rail tab button — links the tab to its panel via aria. */
export const leftTabId = (key: LeftView) => `left-tab-${key}`;

/** DOM id of the single shared tabpanel the active view renders into. */
export const LEFT_TABPANEL_ID = 'left-view-panel';

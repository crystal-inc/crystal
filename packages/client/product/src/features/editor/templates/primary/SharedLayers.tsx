import { use, type ReactNode, type Ref } from 'react';
import { Select } from '@repo/ui-kit/inputs/Select';
import { LayersContext } from '../../ui/layers/context/LayersContext';
import { Layers } from '../../ui/layers';
import {
  CanvasSessionProvider,
  useOptionalCanvasSession,
} from '../../core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '../../core/workspace/WorkspaceDocContext';
import { useSharedLayers } from '../../core/hooks/useSharedLayers';
import { useCodeCanvasReadyScope } from '../../core/code-mode/CodeCanvasReadyScope';
import { usePages } from '../../core/hooks/usePage';
import type { CanvasSession } from '../../core/workspace/canvasSession';
import {
  useCodeSyncLayerMatches,
  type CodeSyncLayerFilter,
} from '../../core/code-mode/useCodeSyncLayerMatches';

interface LayersContentProps {
  contentRef?: Ref<HTMLDivElement>;
  filter?: CodeSyncLayerFilter;
}

const syncStatusOptions = [
  { value: 'all', label: 'All layers' },
  { value: 'in_sync', label: 'In sync' },
  { value: 'out_of_sync', label: 'Out of sync' },
  { value: 'working', label: 'Working' },
] satisfies { value: CodeSyncLayerFilter; label: string }[];

export function CodeSyncLayersFilter({
  value,
  onChange,
}: {
  value: CodeSyncLayerFilter;
  onChange: (filter: CodeSyncLayerFilter) => void;
}) {
  return (
    <Select
      aria-label='Filter layers by code sync status'
      value={value}
      onChange={(next) => {
        const option = syncStatusOptions.find(({ value }) => value === next);
        if (option) onChange(option.value);
      }}
      options={syncStatusOptions}
      appearance='plain'
      menuSurface='floating'
      menuMinWidth={120}
      className='mr-4 h-7 max-w-[50%] shrink-0 text-section-label'
    />
  );
}

function CodeSyncLayersTree({
  filter,
  label,
  contentRef,
}: LayersContentProps & { filter: CodeSyncLayerFilter; label?: string }) {
  const matchingNodeIds = useCodeSyncLayerMatches(filter);
  const branchFilter = useCodeCanvasReadyScope() ?? undefined;
  return (
    <Layers.Tree
      label={label}
      contentRef={contentRef}
      matchingNodeIds={matchingNodeIds}
      branchFilter={branchFilter}
    />
  );
}

function SharedLayerTree({
  filter,
  ...props
}: LayersContentProps & { label?: string }) {
  return filter === undefined ? (
    <Layers.Tree {...props} />
  ) : (
    <CodeSyncLayersTree filter={filter} {...props} />
  );
}

function CanvasLayers({
  label,
  focus,
  contentRef,
  filter,
}: LayersContentProps & {
  label: string;
  focus: () => void;
}) {
  return (
    <section
      className='flex min-h-0 flex-1 flex-col'
      onPointerDownCapture={focus}
      onFocusCapture={focus}
    >
      <SharedLayerTree
        label={`${label} layers`}
        contentRef={contentRef}
        filter={filter}
      />
    </section>
  );
}

function LayersTitle() {
  const { pages, activePageId } = usePages();
  const name = pages.find((page) => page.id === activePageId)?.name;
  return name ? `Layers (${name})` : 'Layers';
}

/**
 * The panel's heading. With one canvas on screen it is just "Layers" — the
 * page is the tab the user is looking at. In a split it names the page whose
 * layers it lists, the focused canvas's: "Layers (Page 1)", read inside that
 * canvas's own scope, so a side canvas on another page or document names ITS
 * page.
 */
export function SharedLayersTitle() {
  const main = useOptionalCanvasSession();
  const layers = useSharedLayers();
  if (!layers.split) return 'Layers';
  const session = layers.showsSide && layers.side ? layers.side : main;
  return session ? (
    <ScopedLayers session={session}>
      <LayersTitle />
    </ScopedLayers>
  ) : (
    <LayersTitle />
  );
}
function ScopedLayers({
  session,
  children,
}: {
  session: CanvasSession;
  children: ReactNode;
}) {
  return (
    <WorkspaceDocProvider value={session.document}>
      <CanvasSessionProvider value={session}>{children}</CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
}
/** The actual sidebar owns Main page/row rename state; standalone trees own it here. */
function MainLayersOwner({ children }: { children: ReactNode }) {
  const existing = use(LayersContext);
  return existing ? children : <Layers.Provider>{children}</Layers.Provider>;
}
/** One tree, for whichever canvas has the focus, reusing the same Layers compound. */
export function SharedLayers({ contentRef, filter }: LayersContentProps) {
  const main = useOptionalCanvasSession();
  const layers = useSharedLayers();
  return (
    <MainLayersOwner>
      {layers.showsSide && layers.side ? (
        <ScopedLayers key={layers.side.descriptor.viewId} session={layers.side}>
          <Layers.Provider>
            <CanvasLayers
              contentRef={contentRef}
              filter={filter}
              label='Side'
              focus={() => layers.focus(layers.side!.descriptor.viewId)}
            />
          </Layers.Provider>
        </ScopedLayers>
      ) : main ? (
        <ScopedLayers session={main}>
          <CanvasLayers
            contentRef={contentRef}
            filter={filter}
            label='Main'
            focus={() => layers.focus(main.descriptor.viewId)}
          />
        </ScopedLayers>
      ) : (
        <SharedLayerTree contentRef={contentRef} filter={filter} />
      )}
    </MainLayersOwner>
  );
}

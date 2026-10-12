import { use, type ReactNode } from 'react';
import { Columns3 } from '@repo/ui-kit/icons';
import { LayersContext } from '../../ui/layers/context/LayersContext';
import { Layers } from '../../ui/layers';
import { CanvasSessionProvider } from '../../core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '../../core/workspace/WorkspaceDocContext';
import { useSharedLayers, type SharedLayersState } from '../../core/hooks/useSharedLayers';
import { usePages } from '../../core/hooks/usePage';
import type { CanvasSession } from '../../core/workspace/canvasSession';

function CanvasLayers({ label, focus, showHeading }: {
  label: string;
  focus: () => void;
  showHeading: boolean;
}) {
  const { pages, activePageId } = usePages();
  const page = pages.find((page) => page.id === activePageId);
  return (
    <section
      className='flex min-h-0 min-w-0 flex-1 flex-col'
      onPointerDownCapture={focus}
      onFocusCapture={focus}
    >
      {showHeading ? (
        <h3 className='truncate px-2 py-1 text-section-label text-foreground-muted'>
          {label}{page ? ` · ${page.name}` : ''}
        </h3>
      ) : null}
      <Layers.Tree label={`${label} layers`} />
    </section>
  );
}

function ScopedLayers({ session, children }: { session: CanvasSession; children: ReactNode }) {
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

export function SharedLayersToggle({ layers }: { layers: SharedLayersState }) {
  if (!layers.canSplit) return null;
  const label = layers.expanded ? 'Hide side layers' : 'Show side layers';
  return (
    <button
      type='button'
      aria-label={label}
      title={label}
      aria-expanded={layers.expanded}
      onClick={layers.toggle}
      className='ml-auto flex size-6 shrink-0 items-center justify-center rounded-md text-foreground-secondary hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground'
    >
      <Columns3 aria-hidden='true' size={14} />
    </button>
  );
}

/** One card, with one independently scoped tree per visible canvas column. */
export function SharedLayersTree({ layers }: { layers: SharedLayersState }) {
  const sessions = layers.expanded ? layers.canvases : layers.canvases.slice(0, 1);
  return (
    <MainLayersOwner>
      <div className='flex min-h-0 flex-1 divide-x divide-dashed divide-border'>
        {sessions.length === 0 ? <Layers.Tree /> : sessions.map((session) => {
          const paneId = session.descriptor.paneId;
          const label = paneId.charAt(0).toUpperCase() + paneId.slice(1);
          const tree = (
            <CanvasLayers
              label={label}
              focus={() => layers.focus(session.descriptor.viewId)}
              showHeading={layers.expanded}
            />
          );
          return (
            <ScopedLayers key={session.descriptor.viewId} session={session}>
              {paneId === 'main' ? tree : <Layers.Provider>{tree}</Layers.Provider>}
            </ScopedLayers>
          );
        })}
      </div>
    </MainLayersOwner>
  );
}

export function SharedLayers() {
  const layers = useSharedLayers();
  return (
    <>
      {layers.canSplit ? <div className='flex justify-end px-2'><SharedLayersToggle layers={layers} /></div> : null}
      <SharedLayersTree layers={layers} />
    </>
  );
}

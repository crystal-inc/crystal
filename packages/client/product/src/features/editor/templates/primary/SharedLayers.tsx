import { use, type ReactNode, type Ref } from 'react';
import { LayersContext } from '../../ui/layers/context/LayersContext';
import { Layers } from '../../ui/layers';
import {
  CanvasSessionProvider,
  useOptionalCanvasSession,
} from '../../core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '../../core/workspace/WorkspaceDocContext';
import { useSharedLayers } from '../../core/hooks/useSharedLayers';
import { usePages } from '../../core/hooks/usePage';
import type { CanvasSession } from '../../core/workspace/canvasSession';

interface LayersContentProps {
  contentRef?: Ref<HTMLDivElement>;
}

function CanvasLayers({
  label,
  focus,
  contentRef,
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
      <Layers.Tree label={`${label} layers`} contentRef={contentRef} />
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
export function SharedLayers({ contentRef }: LayersContentProps) {
  const main = useOptionalCanvasSession();
  const layers = useSharedLayers();
  return (
    <MainLayersOwner>
      {layers.showsSide && layers.side ? (
        <ScopedLayers key={layers.side.descriptor.viewId} session={layers.side}>
          <Layers.Provider>
            <CanvasLayers
              contentRef={contentRef}
              label='Side'
              focus={() => layers.focus(layers.side!.descriptor.viewId)}
            />
          </Layers.Provider>
        </ScopedLayers>
      ) : main ? (
        <ScopedLayers session={main}>
          <CanvasLayers
            contentRef={contentRef}
            label='Main'
            focus={() => layers.focus(main.descriptor.viewId)}
          />
        </ScopedLayers>
      ) : (
        <Layers.Tree contentRef={contentRef} />
      )}
    </MainLayersOwner>
  );
}

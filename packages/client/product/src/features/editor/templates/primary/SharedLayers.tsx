import { Layers } from '../../ui/layers';
import {
  CanvasSessionProvider,
  useOptionalCanvasSession,
} from '../../core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '../../core/workspace/WorkspaceDocContext';
import { useSharedLayers } from '../../core/hooks/useSharedLayers';
import { usePages } from '../../core/hooks/usePage';
import type { CanvasSession } from '../../core/workspace/canvasSession';

function CanvasLayers({ label, focus }: { label: string; focus: () => void }) {
  const { pages, activePageId } = usePages();
  const page = pages.find((page) => page.id === activePageId);
  return (
    <section
      className='flex min-h-0 flex-1 flex-col'
      onPointerDownCapture={focus}
      onFocusCapture={focus}
    >
      <h3 className='px-2 py-1 text-section-label text-foreground-muted'>
        {label}
        {page ? ` · ${page.name}` : ''}
      </h3>
      <Layers.Provider>
        <Layers.Tree label={`${label} layers`} />
      </Layers.Provider>
    </section>
  );
}
function ScopedLayers({
  session,
  label,
  focus,
}: {
  session: CanvasSession;
  label: string;
  focus: () => void;
}) {
  return (
    <WorkspaceDocProvider value={session.document}>
      <CanvasSessionProvider value={session}>
        <CanvasLayers label={label} focus={focus} />
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
}
/** Two labeled trees reuse the same Layers compound in the one sidebar module. */
export function SharedLayers() {
  const main = useOptionalCanvasSession();
  const layers = useSharedLayers();
  return (
    <>
      {layers.side ? (
        <button
          type='button'
          aria-expanded={layers.visible}
          onClick={layers.toggle}
          className='px-2 py-1 text-left text-section-label text-foreground-secondary'
        >
          {layers.visible ? 'Hide side layers' : 'Show side layers'}
        </button>
      ) : null}
      {main ? (
        <ScopedLayers
          session={main}
          label='Main'
          focus={() => layers.focus(main.descriptor.viewId)}
        />
      ) : (
        <Layers.Tree />
      )}
      {layers.visible && layers.side ? (
        <ScopedLayers
          key={layers.side.descriptor.viewId}
          session={layers.side}
          label='Side'
          focus={() => layers.focus(layers.side!.descriptor.viewId)}
        />
      ) : null}
    </>
  );
}

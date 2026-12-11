import { use, type ReactNode, type Ref } from 'react';
import { LayersContext } from '../../ui/layers/context/LayersContext';
import { Layers } from '../../ui/layers';
import { useOptionalCanvasSession } from '../../core/workspace/CanvasSessionContext';

interface LayersContentProps {
  contentRef?: Ref<HTMLDivElement>;
}

/** The actual sidebar owns Main page/row rename state; standalone trees own it here. */
function MainLayersOwner({ children }: { children: ReactNode }) {
  const existing = use(LayersContext);
  return existing ? children : <Layers.Provider>{children}</Layers.Provider>;
}

/** Main canvas's layer tree, reusing the same Layers compound. */
export function SharedLayers({ contentRef }: LayersContentProps) {
  const main = useOptionalCanvasSession();
  return (
    <MainLayersOwner>
      {main ? (
        <section className='flex min-h-0 flex-1 flex-col'>
          <Layers.Tree label='Main layers' contentRef={contentRef} />
        </section>
      ) : (
        <Layers.Tree contentRef={contentRef} />
      )}
    </MainLayersOwner>
  );
}

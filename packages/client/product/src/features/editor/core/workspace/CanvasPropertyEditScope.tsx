import { findScenePage } from '../engine/scenePage';
import { createContext, use, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { SceneGraph } from '@repo/engine/scene';
import { useSceneGraph } from '../hooks/useSelectedScene';
import { useOptionalCanvasSession } from './CanvasSessionContext';
import type { CanvasSession } from './canvasSession';
import { createCanvasLiveEditBinding } from './canvasLiveEditBinding';
import type { LiveEditSessionBinding } from './useLiveEditSession';
const Context = createContext<LiveEditSessionBinding | null>(null);
function OwnedEditScope({
  canvas,
  graph,
  children,
}: {
  canvas: CanvasSession;
  graph: SceneGraph;
  children: ReactNode;
}) {
  const [binding] = useState(() => createCanvasLiveEditBinding(canvas, graph));
  useMountEffect(() => {
    const abort = () => binding.cancel();
    canvas.signal.addEventListener('abort', abort, { once: true });
    const releaseRenderer = canvas.subscribeRenderer(abort);
    return () => {
      canvas.signal.removeEventListener('abort', abort);
      releaseRenderer();
      binding.dispose();
    };
  });
  return <Context value={binding}>{children}</Context>;
}
/** Retargeting replaces the one panel edit owner; pending commits retain their captured source. */
export function CanvasPropertyEditScope({ children }: { children: ReactNode }) {
  const canvas = useOptionalCanvasSession();
  const graph = useSceneGraph();
  if (!canvas || !graph) return children;
  const page = findScenePage(canvas.document, graph);
  return (
    <OwnedEditScope
      key={`${canvas.descriptor.viewId}:${page?.id}`}
      canvas={canvas}
      graph={graph}
    >
      {children}
    </OwnedEditScope>
  );
}
export function useOptionalCanvasPropertyEditBinding() {
  return use(Context);
}

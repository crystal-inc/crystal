import { usePrototypeCanvasMarks } from '@/features/editor/core/hooks/usePrototypeCanvasMarks';
import { usePrototypeMode } from '@/features/editor/core/hooks/usePrototypeMode';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { usePresenting } from '@/features/editor/core/hooks/useTool';
import { MANY_CONNECTIONS } from './PrototypeConnectionLayer';

/**
 * Says that `PrototypeConnectionLayer` draws only the selection's connections
 * on this page. The shell places it above the toolbar, which would cover it at
 * the bottom of the canvas.
 */
export function ManyConnectionsNote() {
  const { active } = usePrototypeMode();
  const presenting = usePresenting();
  if (!active || presenting) return null;
  return <PageNote />;
}

/** Reads the page's connections only in Prototype mode. */
function PageNote() {
  const { connections } = usePrototypeCanvasMarks(useSceneGraph());
  if (connections.length <= MANY_CONNECTIONS) return null;
  return (
    <div
      role='status'
      className='rounded-md px-2 py-1 text-caption font-medium'
      style={{
        // Text only: the canvas under it keeps the pointer.
        pointerEvents: 'none',
        background: 'var(--prototype)',
        color: 'var(--prototype-foreground)',
      }}
    >
      Many connections — showing the selection&apos;s only
    </div>
  );
}

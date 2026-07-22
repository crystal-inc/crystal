import { useRendererStatus } from '@/features/editor/core/hooks/useRendererStatus';
import { getClientHost, type RendererHost } from '@/platform';

const READY_LABELS = {
  wasm: 'Canvas renderer: WASM',
  native: 'Canvas renderer: Metal',
} as const satisfies Record<RendererHost['kind'], string>;

export function CanvasBackendDiagnostic() {
  const status = useRendererStatus();
  const label =
    status.kind === 'ready'
      ? READY_LABELS[getClientHost().renderer.kind]
      : status.kind === 'fatal'
        ? 'Canvas renderer: Unavailable'
        : 'Canvas renderer: Loading';

  return <output aria-label={label} className="sr-only" />;
}

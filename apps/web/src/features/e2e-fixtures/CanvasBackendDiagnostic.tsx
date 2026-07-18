import { resolveCanvasBackend } from '@/features/editor/core/engine/engineFlip';
import { useRendererStatus } from '@/features/editor/core/hooks/useRendererStatus';

const READY_LABELS = {
  'render-core': 'Canvas renderer: WASM',
  'render-core-native': 'Canvas renderer: Metal',
} as const;

export function CanvasBackendDiagnostic() {
  const status = useRendererStatus();
  const label =
    status.kind === 'ready'
      ? READY_LABELS[resolveCanvasBackend()]
      : status.kind === 'fatal'
        ? 'Canvas renderer: Unavailable'
        : 'Canvas renderer: Loading';

  return <output aria-label={label} className="sr-only" />;
}

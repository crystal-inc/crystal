import { useSyncExternalStore } from 'react';
import { canvasBackendStatus } from '@/features/editor/core/engine/canvasBackendStatus';

const LABELS = {
  loading: 'Canvas renderer: Loading',
  'render-core': 'Canvas renderer: WASM',
  'render-core-native': 'Canvas renderer: Metal',
  pixi: 'Canvas renderer: Pixi',
} as const;

export function CanvasBackendDiagnostic() {
  const backend = useSyncExternalStore(
    canvasBackendStatus.subscribe,
    canvasBackendStatus.get,
  );

  return <output aria-label={LABELS[backend]} className="sr-only" />;
}

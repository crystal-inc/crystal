import { devTrace } from '@repo/shared';
import type { NativeRenderCoreHost } from '@/platform';

const owners = new Set<object>();
const outputOwners = new Map<string, object>();
/** Each output marks itself active; page transparency follows all active outputs. */
export function wireCanvasActive(
  host: NativeRenderCoreHost,
  outputId = 'main-canvas',
): () => void {
  const owner = {};
  outputOwners.set(outputId, owner);
  devTrace('canvas-output.active', () => ({ outputId, active: true }));
  owners.add(owner);
  host.setCanvasActive(true);
  document.documentElement.classList.add('native-canvas-active');
  return () => {
    owners.delete(owner);
    if (outputOwners.get(outputId) === owner) {
      outputOwners.delete(outputId);
      host.setCanvasActive(false);
    }
    document.documentElement.classList.toggle(
      'native-canvas-active',
      owners.size > 0,
    );
  };
}

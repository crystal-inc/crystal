import type { NativeRenderCoreHost } from '@/platform';

const owners = new Set<object>();
const outputOwners = new Map<string, object>();

/** Each output owns its own visibility; page transparency follows all live outputs. */
export function wireCanvasActive(
  host: NativeRenderCoreHost,
  outputId = 'main-canvas',
): () => void {
  const owner = {};
  owners.add(owner);
  outputOwners.set(outputId, owner);
  host.setCanvasActive(true);
  document.documentElement.classList.add('native-canvas-active');
  return () => {
    owners.delete(owner);
    if (outputOwners.get(outputId) === owner) {
      outputOwners.delete(outputId);
      host.setCanvasActive(false);
    }
    if (owners.size === 0)
      document.documentElement.classList.remove('native-canvas-active');
  };
}

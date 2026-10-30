import { devTrace } from '@repo/shared';
import type { NativeRenderCoreHost } from '@/platform';

const owners = new Set<object>();
const outputOwners = new Map<string, object>();
interface CanvasOutputVisibility {
  isVisible(): boolean;
  subscribe(listener: () => void): () => void;
}
/** Each output owns its visibility; page transparency follows all visible outputs. */
export function wireCanvasActive(
  host: NativeRenderCoreHost,
  outputId = 'main-canvas',
  visibility?: CanvasOutputVisibility,
): () => void {
  const owner = {};
  outputOwners.set(outputId, owner);
  let active: boolean | null = null;
  const publish = () => {
    if (outputOwners.get(outputId) !== owner) return;
    const next = visibility?.isVisible() ?? true;
    if (active === next) return;
    active = next;
    devTrace('canvas-output.active', () => ({ outputId, active: next }));
    if (next) owners.add(owner);
    else owners.delete(owner);
    host.setCanvasActive(next);
    document.documentElement.classList.toggle(
      'native-canvas-active',
      owners.size > 0,
    );
  };
  const unsubscribe = visibility?.subscribe(publish);
  publish();
  return () => {
    unsubscribe?.();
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

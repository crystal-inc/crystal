import { getDevTraceStore } from '@repo/shared';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationInstance,
  CanvasAnimationLease,
  CanvasAnimationPort,
} from '@repo/renderer';

/** One terminal view owner. Renderer replacements catch up from the original set clock. */
export function createCanvasAnimationPresentation(
  getPort: () => CanvasAnimationPort | undefined,
  catalog: CanvasAnimationCatalog,
  now = () => performance.now(),
  invalidated?: () => void,
  onPublish?: (
    durationMs: number,
    instances: readonly CanvasAnimationInstance[],
  ) => void,
) {
  let port: CanvasAnimationPort | undefined;
  let lease: CanvasAnimationLease | undefined;
  let offInvalidation: (() => void) | undefined;
  let disposed = false;
  let acceptedAt = now();
  let values: readonly CanvasAnimationInstance[] = [];
  let published = '';
  const publish = () => {
    if (!lease) return;
    const started =
      onPublish && getDevTraceStore() ? performance.now() : undefined;
    const identity = JSON.stringify(
      values.map(({ elapsedMs: _elapsed, ...value }) => value),
    );
    if (identity === published) return;
    published = identity;
    lease.set(
      values.map((value) => ({
        ...value,
        elapsedMs: value.elapsedMs + Math.max(0, now() - acceptedAt),
      })),
    );
    if (started !== undefined) onPublish?.(performance.now() - started, values);
  };
  const rebind = (force = false) => {
    if (disposed) return;
    const next = getPort();
    if (next === port && lease && !force) return;
    offInvalidation?.();
    lease?.dispose();
    port = next;
    lease = port?.acquire(catalog);
    published = '';
    offInvalidation = port?.subscribeInvalidation?.(() => {
      if (disposed || port !== next) return;
      lease?.dispose();
      lease = undefined;
      // Re-read the current page before publishing into a completed binding.
      // A product page observer may have run either before or after this frame.
      values = [];
      invalidated?.();
      rebind();
    });
    publish();
  };
  return {
    rebind,
    clearPage() {
      if (disposed) return;
      values = [];
      rebind(true);
    },
    set(instances: readonly CanvasAnimationInstance[]) {
      if (disposed) return;
      const at = now();
      // Incoming elapsed values are supplied by stable activity anchors. A caller
      // can also update a stable instance without advancing its elapsed snapshot.
      const previous = new Map(values.map((value) => [value.id, value]));
      values = instances.map((value) => {
        const old = previous.get(value.id);
        return old?.generation === value.generation &&
          old.clipId === value.clipId
          ? {
              ...value,
              elapsedMs: Math.max(
                value.elapsedMs,
                old.elapsedMs + Math.max(0, at - acceptedAt),
              ),
            }
          : value;
      });
      acceptedAt = at;
      rebind();
      publish();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offInvalidation?.();
      lease?.dispose();
      lease = undefined;
      values = [];
    },
  };
}

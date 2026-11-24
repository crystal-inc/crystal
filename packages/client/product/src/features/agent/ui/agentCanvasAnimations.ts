import { createCacheScope, devTrace, getDevTraceStore } from '@repo/shared';
import { cssToRgba32 } from '@repo/paint';
import { useAppThemeStore } from '@/shared/stores/theme';
import { readCanvasSelectionToken } from '@/features/editor/core/engine/canvasStyles';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationInstance,
  CanvasAnimationLease,
  CanvasAnimationPlacement,
  CanvasAnimationPort,
} from '@repo/renderer';
import type { CanvasQuad } from './agentCanvasGeometry';
import manifest from './canvas-animation-assets/manifest.json';
import {
  photoAnimationClips,
  photoLoadingImage,
} from './image-reveal/photoAnimationClips';
// Inline these small masks so the shared registry can load them on web and
// tauri without a host-specific URL or a runtime request.
// The manifest remains authoritative when a source export changes a filename.
const imageSources = import.meta.glob<string>(
  './canvas-animation-assets/*.png',
  {
    eager: true,
    query: '?inline',
    import: 'default',
  },
);
const exported = manifest as unknown as CanvasAnimationCatalog;
// Reuse the source-exported non-scaling outline; activity owns its static alpha.
const breathe = exported.clips.find((clip) => clip.id === 'breathe')!;
const outlines = breathe.primitives.map((primitive) => ({
  ...primitive,
  samples: [{ timeMs: 0, transform: [1, 0, 0, 1, 0, 0] as const, opacity: 1 }],
}));
const outline: CanvasAnimationClip = {
  ...breathe,
  id: 'outline',
  introDurationMs: 0,
  loop: false,
  primitives: outlines,
  reducedMotion: { primitives: outlines },
};
export const agentCanvasAnimationCatalog: CanvasAnimationCatalog = {
  ...exported,
  sourceFingerprint: `${exported.sourceFingerprint}:photo-v1`,
  images: [
    ...exported.images.map((image) => {
      const src = imageSources[`./canvas-animation-assets/${image.src}`];
      if (!src)
        throw new Error(
          `Missing generated canvas animation image: ${image.src}`,
        );
      return { ...image, src };
    }),
    photoLoadingImage,
  ],
  clips: [...exported.clips, outline, ...photoAnimationClips],
};

export function agentCanvasWorldPlacement(
  q: CanvasQuad,
): Extract<CanvasAnimationPlacement, { kind: 'world' }> {
  return {
    kind: 'world',
    quad: [q[0].x, q[0].y, q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y],
  };
}
export function agentCanvasTintAlpha(tint: number, opacity: number): number {
  return (
    ((tint & 0xffffff00) |
      Math.round((tint & 255) * Math.max(0, Math.min(1, opacity)))) >>>
    0
  );
}

/** One terminal view owner. Renderer replacements catch up from the original set clock. */
export function createAgentCanvasAnimations(
  getPort: () => CanvasAnimationPort | undefined,
  now = () => performance.now(),
  invalidated?: () => void,
  catalog: CanvasAnimationCatalog = agentCanvasAnimationCatalog,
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
    const started = getDevTraceStore() ? performance.now() : undefined;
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
    if (started !== undefined) {
      const durationMs = performance.now() - started;
      devTrace('design-agent.animation-publish', () => ({
        durationMs,
        instances: values.length,
        clips: [...new Set(values.map(({ clipId }) => clipId))],
      }));
    }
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

/** Current CSS roles, read on mount/theme/style changes, never on geometry or camera ticks. */
export function createAgentCanvasTints(root: HTMLElement) {
  const scope = createCacheScope();
  // Owner: mounted view; one current theme tuple, invalidated by theme/CSS changes.
  const current = scope.slot<readonly number[]>([]);
  const read = () => {
    const style = getComputedStyle(root);
    const canvasStyle = getComputedStyle(document.documentElement);
    current.current = [
      cssToRgba32(readCanvasSelectionToken(canvasStyle)),
      cssToRgba32(style.getPropertyValue('--agent-look-light').trim()),
      cssToRgba32(style.getPropertyValue('--agent-review-light').trim()),
    ];
  };
  read();
  return {
    read: () => current.current,
    subscribe(listener: () => void) {
      const update = () => {
        read();
        listener();
      };
      const off = useAppThemeStore.subscribe(update);
      const observer = new MutationObserver(update);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
      if (import.meta.env?.DEV)
        observer.observe(document.head, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      return () => {
        off();
        observer.disconnect();
        scope.dispose();
      };
    },
  };
}

import { createCacheScope, devTrace } from '@repo/shared';
import { cssToRgba32 } from '@repo/paint';
import { useAppThemeStore } from '@/shared/stores/theme';
import { readCanvasSelectionToken } from '@/features/editor/core/engine/canvasStyles';
import { createCanvasAnimationPresentation } from '@/features/editor/core/engine/createCanvasAnimationPresentation';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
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
export const agentCanvasLoaderClip = exported.clips.find(
  (clip) => clip.id === 'loader',
)!;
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

export function createAgentCanvasAnimations(
  getPort: () => CanvasAnimationPort | undefined,
  now = () => performance.now(),
  invalidated?: () => void,
  catalog: CanvasAnimationCatalog = agentCanvasAnimationCatalog,
) {
  return createCanvasAnimationPresentation(
    getPort,
    catalog,
    now,
    invalidated,
    (durationMs, values) =>
      devTrace('design-agent.animation-publish', () => ({
        durationMs,
        instances: values.length,
        clips: [...new Set(values.map(({ clipId }) => clipId))],
      })),
  );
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

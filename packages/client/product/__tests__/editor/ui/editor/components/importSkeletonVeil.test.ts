import { describe, expect, it } from 'vitest';
import type { CanvasAnimationInstance } from '@repo/renderer';
import { IMPORT_SKELETON_FADE_OUT_MS } from '@/features/editor/ui/editor/components/importSkeletonClip';
import { createImportSkeletonVeil } from '@/features/editor/ui/editor/components/importSkeletonVeil';

const quad = [
  { x: 0, y: 0 },
  { x: 1440, y: 0 },
  { x: 1440, y: 3600 },
  { x: 0, y: 3600 },
] as const;

function harness(options: { transitions?: boolean; reduced?: boolean } = {}) {
  let ids: string[] = ['frame'];
  let onCanvas = true;
  let page: object = {};
  let now = 1000;
  let published: readonly CanvasAnimationInstance[] = [];
  let wake: { at: number; run: () => void } | null = null;
  const veil = createImportSkeletonVeil(
    {
      placeholderIds: () => ids,
      readQuad: (id) => (onCanvas && ids.includes(id) ? quad : null),
      showing: () => page,
      transitions: () => options.transitions ?? true,
      reducedMotion: () => options.reduced ?? false,
      publish: (instances) => {
        published = instances;
      },
      now: () => now,
      later(delayMs, run) {
        wake = { at: now + delayMs, run };
        return () => {
          wake = null;
        };
      },
    },
    [1, 2],
  );
  return {
    veil,
    published: () => published,
    remove: () => {
      ids = [];
    },
    /** The frame's node is gone while the import still lists it. */
    deleteNode: () => {
      onCanvas = false;
    },
    switchPage: () => {
      page = {};
      onCanvas = false;
    },
    advance(ms: number) {
      now += ms;
      if (wake && wake.at <= now) {
        const { run } = wake;
        wake = null;
        run();
      }
    },
  };
}

describe('import skeleton veil', () => {
  it('fades a frame’s look out where it was once the frame goes, then drops it', () => {
    const h = harness();
    h.veil.refresh();
    const [shown] = h.published();
    expect(shown).toMatchObject({
      id: 'import-skeleton:frame',
      followNodeId: 'frame',
      tints: [1, 2],
    });
    expect(shown!.tintFade).toBeUndefined();

    h.advance(500);
    h.remove();
    h.veil.refresh();
    const [leaving] = h.published();
    expect(leaving).toMatchObject({
      id: shown!.id,
      generation: shown!.generation,
      placement: shown!.placement,
      tintFade: {
        startMs: 500,
        durationMs: IMPORT_SKELETON_FADE_OUT_MS,
        opacity: 1,
        easing: 'ease-out-cubic',
      },
    });

    h.advance(IMPORT_SKELETON_FADE_OUT_MS);
    expect(h.published()).toEqual([]);
  });

  it('drops the look at once under reduced motion or without renderer transitions', () => {
    for (const options of [{ reduced: true }, { transitions: false }]) {
      const h = harness(options);
      h.veil.refresh();
      expect(h.published()).toHaveLength(1);
      h.remove();
      h.veil.refresh();
      expect(h.published()).toEqual([]);
    }
  });

  it('still fades out when the frame leaves the canvas before the import forgets it', () => {
    const h = harness();
    h.veil.refresh();
    h.advance(500);
    // The reveal removes the frame node first, then ends the tracking.
    h.deleteNode();
    h.veil.refresh();
    // No frame without the veil between the node going and the fade-out.
    expect(h.published()).toHaveLength(1);
    expect(h.published()[0]!.tintFade).toBeUndefined();
    h.remove();
    h.veil.refresh();
    expect(h.published()).toHaveLength(1);
    expect(h.published()[0]!.tintFade?.durationMs).toBe(
      IMPORT_SKELETON_FADE_OUT_MS,
    );
  });

  it('leaves no look to fade out on another page', () => {
    const h = harness();
    h.veil.refresh();
    h.advance(500);
    h.switchPage();
    h.veil.refresh();
    h.remove();
    h.veil.refresh();
    expect(h.published()).toEqual([]);
  });
});

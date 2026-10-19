import { describe, expect, it } from 'vitest';
import { runScenario } from '../src/metrics/collect';
import { SELECTION_SCENES } from '../src/scene/selectionScenes';
import type { Script, Step } from '../src/script/types';
import { generateScene } from '../src/scene/generateScene';

// Fixed expected counts from the regression fixtures, independent of the
// scene generator. Scenarios live only in tests, not the dev CLI catalog.
const EXPECTED_SELECTIONS = {
  'selection-auto-layout-1000': {
    all: {
      expectSelectionCount: 250,
    },
    small: {
      expectSelectionCount: 1,
    },
  },
  'selection-instances-1000': {
    all: {
      expectSelectionCount: 997,
    },
    small: {
      expectSelectionCount: 1,
    },
  },
  'selection-mixed-1000': {
    all: {
      expectSelectionCount: 917,
    },
    small: {
      expectSelectionCount: 5,
    },
  },
  'selection-mixed-10000': {
    all: {
      expectSelectionCount: 9197,
    },
    small: {
      expectSelectionCount: 5,
    },
  },
  'selection-plain-1000': {
    all: {
      expectSelectionCount: 1000,
    },
    small: {
      expectSelectionCount: 1,
    },
  },
};

function marqueeScenario(
  scene: (typeof SELECTION_SCENES)[number],
  footprint: 'small' | 'all',
): Script {
  const expected = EXPECTED_SELECTIONS[scene.id][footprint];
  const pointer = (phase: string): Step => ({
    kind: 'pointer',
    phase,
    from: [5, 5],
    to:
      footprint === 'all'
        ? [1190, 790]
        : scene.profile === 'mixed'
          ? [285, 185]
          : [85, 85],
    steps: 40,
    ...expected,
  });
  return {
    id: `marquee-${scene.id}-${footprint}`,
    scene: scene.id,
    steps: [
      { kind: 'settle', phase: 'setup', maxFrames: 120 },
      {
        kind: 'camera',
        phase: 'setup',
        x: 30,
        y: 30,
        scale: footprint === 'all' ? 0.04 : 1,
        frames: 5,
      },
      pointer('cold'),
      { kind: 'settle', phase: 'cold-settle', maxFrames: 120, ...expected },
      pointer('warm'),
      { kind: 'settle', phase: 'warm-settle', maxFrames: 120, ...expected },
      { kind: 'idle', phase: 'idle', frames: 30, ...expected },
    ],
  };
}

describe('selection benchmark scenarios', () => {
  it.each(SELECTION_SCENES)(
    'pins both selection counts for $id to the fixture contract',
    async (scene) => {
      const generated = await generateScene(scene.id);
      try {
        for (const footprint of ['small', 'all'] as const) {
          const script = marqueeScenario(scene, footprint);
          const ids =
            footprint === 'small'
              ? generated.selection!.smallSelectionIds
              : generated.selection!.allSelectionIds;
          expect(generated.nodeCount).toBe(scene.nodeCount);
          expect(script.scene).toBe(scene.id);
          const pointers = script.steps.filter(
            (step) => step.kind === 'pointer',
          );
          expect(pointers).toHaveLength(2);
          for (const step of pointers) {
            expect(step.expectSelectionCount).toBe(ids.length);
          }
        }
      } finally {
        await generated.doc.destroy();
      }
    },
    30000,
  );

  // Boot sequentially: the real editor shares process-level stores.
  for (const scene of SELECTION_SCENES.filter(
    (scene) => scene.nodeCount <= 1000,
  )) {
    for (const footprint of ['small', 'all'] as const) {
      it(`executes ${scene.id} ${footprint} through the real editor`, async () => {
        const script = marqueeScenario(scene, footprint);
        const results = await runScenario({ scene: scene.id, script });
        expect(results.some((row) => row.phase === 'cold')).toBe(true);
        expect(results.some((row) => row.phase === 'warm')).toBe(true);
      }, 60000);
    }
  }

  it('repeats the mixed small-marquee work counts deterministically', async () => {
    const scene = SELECTION_SCENES.find(
      (scene) => scene.id === 'selection-mixed-1000',
    )!;
    const script = marqueeScenario(scene, 'small');
    const first = await runScenario({ scene: script.scene, script });
    const second = await runScenario({ scene: script.scene, script });
    expect(second).toEqual(first);
  }, 60_000);
});

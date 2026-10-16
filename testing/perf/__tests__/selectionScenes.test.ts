import { describe, expect, it } from 'vitest';
import { runScenario } from '../src/metrics/collect';
import { SELECTION_SCENES } from '../src/scene/selectionScenes';
import type { Script, Step } from '../src/script/types';
import { generateScene } from '../src/scene/generateScene';
import { selectionIdentityDigest } from '../src/script/selectionIdentity';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';

// Fixed expected identities from the regression fixtures, independent of the
// scene generator. Scenarios live only in tests, not the dev CLI catalog.
const EXPECTED_SELECTIONS = {
  'selection-auto-layout-1000': {
    all: {
      expectSelectionCount: 250,
      expectSelectionDigest:
        '217599d40d15c9b606ae5f331f5616e2a424e3b145f94b0c534988b6e513fe1a',
    },
    small: {
      expectSelectionCount: 1,
      expectSelectionDigest:
        '7f09cee0912ef8e31156123ae23736965457049df869071adffa30ef6feaed23',
    },
  },
  'selection-instances-1000': {
    all: {
      expectSelectionCount: 997,
      expectSelectionDigest:
        'b79523cb9cbad209c444bcf032c5cc608389e5d8748793da6da97110750870ce',
    },
    small: {
      expectSelectionCount: 1,
      expectSelectionDigest:
        'ad5dc3edd74394bb63b26424d1ab777a30754e23aa6c71fe96f0742ad19bad03',
    },
  },
  'selection-mixed-1000': {
    all: {
      expectSelectionCount: 917,
      expectSelectionDigest:
        '39c016607cfea9a11e479372b5e2ddaf190cf49deb2efadebc09c94e5d6367fc',
    },
    small: {
      expectSelectionCount: 5,
      expectSelectionDigest:
        '573ff8e4a985c3553ae585734298889cef84ac5a7abb048e05476fa99e3d7e5d',
    },
  },
  'selection-mixed-10000': {
    all: {
      expectSelectionCount: 9197,
      expectSelectionDigest:
        '369ae2bf6d5821c5cb2faecc180354674e764003f7797e37918da250157712b9',
    },
    small: {
      expectSelectionCount: 5,
      expectSelectionDigest:
        'e4eb24ac466df26ff8b61adffd74d2aa22245978eabce95c94e42506bbf761ae',
    },
  },
  'selection-plain-1000': {
    all: {
      expectSelectionCount: 1000,
      expectSelectionDigest:
        'a5aee09fe3ffd8c1dea4b0ca872f97a8e5e059823837380cd492ed1cb597f1d3',
    },
    small: {
      expectSelectionCount: 1,
      expectSelectionDigest:
        'c586aa377def5a7e2eab2b42fa37427a7bcb5190834f4402fe7da60555876297',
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
    'pins both selections for $id to the generated stable identities',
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
            expect(step.expectSelectionDigest).toBe(
              selectionIdentityDigest(
                ids.map((id) => sceneTargetKey(nodeSceneTarget(id))),
              ),
            );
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

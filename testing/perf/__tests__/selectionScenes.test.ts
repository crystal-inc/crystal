import { describe, expect, it } from 'vitest';
import { runScenario } from '../src/metrics/collect';
import { SELECTION_SCENES } from '../src/scene/selectionScenes';
import { loadScriptFile } from '../src/script/scriptCatalog';
import { generateScene } from '../src/scene/generateScene';
import { selectionIdentityDigest } from '../src/script/selectionIdentity';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';

describe('selection benchmark scripts', () => {
  it.each(SELECTION_SCENES)(
    'pins both selections for $id to the generated stable identities',
    async (scene) => {
      const generated = await generateScene(scene.id);
      try {
        for (const footprint of ['small', 'all'] as const) {
          const script = loadScriptFile(`marquee-${scene.id}-${footprint}`);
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
        const script = loadScriptFile(`marquee-${scene.id}-${footprint}`);
        const results = await runScenario({ scene: scene.id, script });
        expect(results.some((row) => row.phase === 'cold')).toBe(true);
        expect(results.some((row) => row.phase === 'warm')).toBe(true);
      }, 60000);
    }
  }

  it('repeats the mixed small-marquee work counts deterministically', async () => {
    const script = loadScriptFile('marquee-selection-mixed-1000-small');
    const first = await runScenario({ scene: script.scene, script });
    const second = await runScenario({ scene: script.scene, script });
    expect(second).toEqual(first);
  }, 60_000);
});

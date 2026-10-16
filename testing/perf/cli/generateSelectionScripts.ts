/** Explicit generator for only the additive selection scripts; never changes old scripts. */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';
import { generateScene } from '../src/scene/generateScene';
import { SELECTION_SCENES } from '../src/scene/selectionScenes';
import { selectionIdentityDigest } from '../src/script/selectionIdentity';
import type { Script, Step } from '../src/script/types';

for (const scene of SELECTION_SCENES) {
  const generated = await generateScene(scene.id);
  try {
    const selection = generated.selection;
    if (!selection)
      throw new Error(`Missing selection fixture contract for ${scene.id}`);
    for (const footprint of ['all', 'small'] as const) {
      const ids =
        footprint === 'all'
          ? selection.allSelectionIds
          : selection.smallSelectionIds;
      const expectation = {
        expectSelectionCount: ids.length,
        expectSelectionDigest: selectionIdentityDigest(
          ids.map((id) => sceneTargetKey(nodeSceneTarget(id))),
        ),
      };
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
        ...expectation,
      });
      const script: Script = {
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
          {
            kind: 'settle',
            phase: 'cold-settle',
            maxFrames: 120,
            ...expectation,
          },
          pointer('warm'),
          {
            kind: 'settle',
            phase: 'warm-settle',
            maxFrames: 120,
            ...expectation,
          },
          { kind: 'idle', phase: 'idle', frames: 30, ...expectation },
        ],
      };
      writeFileSync(
        fileURLToPath(new URL(`../scripts/${script.id}.json`, import.meta.url)),
        `${JSON.stringify(script, null, 2)}\n`,
      );
      console.log(
        `${script.id}: ${generated.nodeCount} nodes, ${ids.length} selected targets`,
      );
    }
  } finally {
    await generated.doc.destroy();
  }
}

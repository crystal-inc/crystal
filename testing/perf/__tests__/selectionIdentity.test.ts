import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';
import { runScript } from '../src/script/runScript';
import { selectionIdentityDigest } from '../src/script/selectionIdentity';
import type { Script, Step } from '../src/script/types';
let booted: BootedEditor | undefined;
afterEach(async () => {
  await booted?.destroy();
  booted = undefined;
});

describe('selection identity contract', () => {
  it('ignores result order but distinguishes equal-sized selections', () => {
    expect(selectionIdentityDigest(['node:a', 'node:b'])).toBe(
      selectionIdentityDigest(['node:b', 'node:a']),
    );
    expect(selectionIdentityDigest(['node:a'])).not.toBe(
      selectionIdentityDigest(['node:b']),
    );
  });

  it('rejects the wrong element even when the selection count is correct', async () => {
    booted = await bootEditor({
      workspaceId: 'identity-proof',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    const graph = booted.doc.getPages()[0]!.sceneGraph;
    const first = createNode('rect', {
      transform: { x: 20, y: 20, width: 50, height: 50 },
    });
    const other = createNode('rect', {
      transform: { x: 200, y: 200, width: 50, height: 50 },
    });
    await booted.doc.atomic('Seed identity proof', () => {
      graph.addNode(first);
      graph.addNode(other);
    });
    booted.flushFrames(3);
    const step: Extract<Step, { kind: 'pointer' }> = {
      kind: 'pointer',
      phase: 'cold',
      from: [30, 30],
      to: [30, 30],
      steps: 1,
      expectSelectionCount: 1,
      expectSelectionDigest: selectionIdentityDigest([
        sceneTargetKey(nodeSceneTarget(other.id)),
      ]),
    };
    const script: Script = {
      id: 'identity-proof',
      scene: 'identity-proof',
      steps: [step],
    };
    await expect(runScript(booted, script)).rejects.toThrow(
      /selected target identity differs/,
    );
    expect(booted.selectionCount()).toBe(1);
    step.expectSelectionDigest = selectionIdentityDigest([
      sceneTargetKey(nodeSceneTarget(first.id)),
    ]);
    await expect(runScript(booted, script)).resolves.toEqual([
      { phase: 'cold', executed: true },
    ]);
    step.expectSelectionDigest = 'not-the-identity';
    await expect(
      runScript(booted, script, 'a-different-scene'),
    ).resolves.toHaveLength(1);
  });
});

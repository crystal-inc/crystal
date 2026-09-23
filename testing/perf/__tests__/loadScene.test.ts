import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { loadScene } from '../src/scene/loadScene';
import { bootEditor } from '../src/boot/bootEditor';

describe('loadScene', () => {
  it('hydrates the same node count every time', async () => {
    const counts: number[] = [];
    for (let i = 0; i < 2; i += 1) {
      const doc = await WorkspaceDoc.createEphemeral({
        workspaceId: `scene-${i}`,
        workspaceName: 's',
        clientId: 1,
      });
      await loadScene(doc, 'mixed-1506');
      counts.push(doc.getPages()[0]!.sceneGraph.getAllNodes().size);
      await doc.destroy();
    }
    expect(counts[0]).toBe(counts[1]);
    expect(counts[0]).toBe(1506);
  });

  /**
   * `loadScene` replays the reader document's nodes into the caller's document via
   * `SceneGraph.addNode` rather than merging the raw update in, so the reader's own
   * (uncontrolled) client id should never reach the caller's writes. Proof, not argument: a
   * leaked client id would change the varint width of a subsequent write and move `deltaBytes`.
   */
  it('preserves the harness clientId pin: a write after loading produces identical deltaBytes across two loads', async () => {
    async function loadThenWriteDeltaBytes(workspaceId: string): Promise<number> {
      const booted = await bootEditor({
        workspaceId,
        width: 1200,
        height: 800,
        dpr: 1,
      });
      try {
        await loadScene(booted.doc, 'mixed-1506');
        booted.flushFrames(3);
        booted.resetCounters();

        const page = booted.doc.getPages()[0]!;
        await booted.doc.atomic('add probe rect', () => {
          page.sceneGraph.addNode(
            createNode('rect', {
              transform: { x: 9000, y: 9000, width: 40, height: 40, rotation: 0 },
            }),
          );
        });
        booted.flushFrames(3);
        return booted.counts.deltaBytes;
      } finally {
        await booted.destroy();
      }
    }

    const first = await loadThenWriteDeltaBytes('pin-proof-1');
    const second = await loadThenWriteDeltaBytes('pin-proof-2');

    // Asserted rather than merely compared: two runs that both wrote zero
    // bytes would satisfy `toBe` while proving nothing.
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(first);
  });
});

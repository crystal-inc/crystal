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
   * The coordinator's ruling on the artifact format (see `task-9-report.md`)
   * traded `NativeSceneSnapshotV4` for a raw `WorkspaceDoc.captureSnapshot()`
   * capture, which carries the Yjs client id embedded in every scalar write
   * instead of interning it away — the exact mechanism Task 4 pinned
   * `clientId: 1` to control. `loadScene` reconstructs the committed capture
   * into an ISOLATED reader document (whose own client id is uncontrolled)
   * and replays its nodes into the caller's document via `SceneGraph.addNode`
   * rather than merging the raw update in — see `loadScene`'s doc comment.
   * That design means the reader's client id should never reach anything the
   * caller's document later writes. This test is the proof rather than the
   * argument: two independent boot → load → write runs must move
   * `deltaBytes` by the SAME amount, because a leaked random client id would
   * change the varint width of every subsequent write and make the two
   * disagree.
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

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getActiveTextLayoutSource,
  notifyTextLayoutSnapshotGeneration,
  resolveOccurrenceLayoutSnapshotFromSource,
  setActiveTextLayoutSource,
  subscribeTextLayoutSnapshots,
} from '../../../src/render-core/readback/activeTextLayoutSource';
import { installTextLayoutSource } from '../../../src/render-core/readback/installTextLayoutSource';
import { LAYOUT_SNAPSHOT_VERSION } from '../../../src/render-core/readback/ReadbackChannel';
import type { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';

function emptySnapshot(revision: number): Uint8Array {
  const bytes = new Uint8Array(13);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, LAYOUT_SNAPSHOT_VERSION);
  view.setBigUint64(1, BigInt(revision), true);
  view.setUint32(9, 0, true);
  return bytes;
}

afterEach(() => setActiveTextLayoutSource(null));

describe('installTextLayoutSource revision gate', () => {
  it('publishes monotonic snapshot generations and disposes subscriptions', () => {
    const seen: number[] = [];
    const dispose = subscribeTextLayoutSnapshots((generation) =>
      seen.push(generation),
    );
    notifyTextLayoutSnapshotGeneration();
    notifyTextLayoutSnapshotGeneration();
    dispose();
    notifyTextLayoutSnapshotGeneration();

    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]! + 1);
  });

  it('returns current geometry and rejects stale/missing expected identity', () => {
    let expected: number | null = 4;
    const serializer = {
      internedId: () => 7,
      expectedTextLayoutRevision: () => expected,
    } as unknown as DeltaSerializerV2;
    const core = {
      layoutSnapshot: () => emptySnapshot(4),
    } as unknown as RenderCoreHost;

    installTextLayoutSource(core, serializer);
    const source = getActiveTextLayoutSource()!;
    expect(source.getLayoutSnapshot('node')).not.toBeNull();

    expected = 5;
    expect(source.getLayoutSnapshot('node')).toBeNull();

    expected = null;
    expect(source.getLayoutSnapshot('node')).toBeNull();
  });

  it('lays out the exact occurrence payload and rejects a stale echoed revision', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 32, height: 180, rotation: 0 },
    });
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'SAME SAME SAME SAME', marks: [] }] },
    ]);
    let stale = false;
    const textLayoutSnapshot = vi.fn(
      (_document: Uint8Array, _width: number, _height: number, revision: number) =>
        emptySnapshot(stale ? revision - 1 : revision),
    );
    const serializer = {
      expectedTextLayoutRevision: () => null,
      internedId: () => undefined,
      resolveFontId: () => 0,
    } as unknown as DeltaSerializerV2;
    const core = {
      layoutSnapshot: () => null,
      textLayoutSnapshot,
    } as unknown as RenderCoreHost;
    const occurrence = { key: 'virtual-instance-7', node };

    installTextLayoutSource(core, serializer);
    expect(resolveOccurrenceLayoutSnapshotFromSource(occurrence)).not.toBeNull();
    expect(textLayoutSnapshot).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      32,
      180,
      expect.any(Number),
    );

    stale = true;
    expect(resolveOccurrenceLayoutSnapshotFromSource(occurrence)).toBeNull();
  });

  it('fails closed before transport when an occurrence exceeds sync admission', () => {
    const node = createNode('text');
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'x'.repeat(5_000), marks: [] }] },
    ]);
    const textLayoutSnapshot = vi.fn(() => emptySnapshot(1));
    const serializer = { resolveFontId: () => 0 } as unknown as DeltaSerializerV2;
    const core = {
      layoutSnapshot: () => null,
      textLayoutSnapshot,
    } as unknown as RenderCoreHost;

    installTextLayoutSource(core, serializer);
    expect(
      resolveOccurrenceLayoutSnapshotFromSource({ key: 'large', node }),
    ).toBeNull();
    expect(textLayoutSnapshot).not.toHaveBeenCalled();
  });

  it('counts text-mark strings against sync admission before font interning', () => {
    const node = createNode('text');
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'x',
            marks: [
              {
                type: 'fontFamily',
                attrs: { value: `Family-${'x'.repeat(5_000)}`, tokenRef: null },
              },
            ],
          },
        ],
      },
    ]);
    const textLayoutSnapshot = vi.fn(() => emptySnapshot(1));
    const resolveFontId = vi.fn(() => 0);
    const serializer = { resolveFontId } as unknown as DeltaSerializerV2;
    const core = {
      layoutSnapshot: () => null,
      textLayoutSnapshot,
    } as unknown as RenderCoreHost;

    installTextLayoutSource(core, serializer);
    expect(
      resolveOccurrenceLayoutSnapshotFromSource({ key: 'large-mark', node }),
    ).toBeNull();
    expect(resolveFontId).not.toHaveBeenCalled();
    expect(textLayoutSnapshot).not.toHaveBeenCalled();
  });
});

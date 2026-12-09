import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getActiveTextLayoutSource,
  notifyTextLayoutSnapshotGeneration,
  resolveLayoutSnapshotFromSource,
  resolveOccurrenceLayoutSnapshotFromSource,
  resolveOccurrenceTextOutlinesFromSource,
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

  it('publishes canonical geometry and defers reads until the current snapshot arrives', () => {
    let expected: number | null = 4;
    const serializer = {
      internedId: (nodeId: string) => (nodeId === 'node' ? 7 : undefined),
      expectedTextLayoutRevision: () => expected,
    } as unknown as DeltaSerializerV2;
    const caretSnapshot = new Uint8Array(41);
    caretSnapshot.set(emptySnapshot(4));
    const view = new DataView(caretSnapshot.buffer);
    view.setUint32(9, 1, true); // One caret-only line, no glyph runs.
    view.setFloat32(13, 12, true);
    view.setFloat32(17, 15, true);
    view.setFloat32(21, 20, true);
    let rendered: Uint8Array | null = null;
    const layoutSnapshot = vi.fn(() => rendered);
    const core = { layoutSnapshot } as unknown as RenderCoreHost;

    expect(getActiveTextLayoutSource()).toBeNull();
    expect(resolveLayoutSnapshotFromSource('node')).toBeNull();
    const source = installTextLayoutSource(core, serializer);
    expect(source).not.toBeNull();
    expect(getActiveTextLayoutSource()).toBe(source);
    expect(resolveLayoutSnapshotFromSource('node')).toBeNull();
    expect(layoutSnapshot).toHaveBeenCalledExactlyOnceWith(7);

    rendered = caretSnapshot;
    const provide = vi.spyOn(source!, 'getLayoutSnapshot');
    const result = resolveLayoutSnapshotFromSource('node');
    expect(provide).toHaveBeenCalledExactlyOnceWith('node');
    expect(result).toBe(provide.mock.results[0]!.value);
    expect(result).toMatchObject({
      lines: [{ blockStart: 12, blockSize: 20, baseline: 15, runs: [] }],
      blockSize: 32,
    });
    expect(resolveLayoutSnapshotFromSource('other')).toBeNull();

    expected = 5;
    expect(resolveLayoutSnapshotFromSource('node')).toBeNull();
    expected = null;
    expect(resolveLayoutSnapshotFromSource('node')).toBeNull();

    expected = 4;
    expect(installTextLayoutSource(null, serializer)).toBeNull();
    expect(getActiveTextLayoutSource()).toBeNull();
    expect(resolveLayoutSnapshotFromSource('node')).toBeNull();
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
      (
        _document: Uint8Array,
        _width: number,
        _height: number,
        revision: number,
      ) => emptySnapshot(stale ? revision - 1 : revision),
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
    expect(
      resolveOccurrenceLayoutSnapshotFromSource(occurrence),
    ).not.toBeNull();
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
    const serializer = {
      resolveFontId: () => 0,
    } as unknown as DeltaSerializerV2;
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

  it('outlines an occurrence of export size that same-frame measurement refuses', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 300, height: 40, rotation: 0 },
    });
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'x'.repeat(5_000), marks: [] }] },
    ]);
    const outlinesFor = (revision: number) => {
      const bytes = new Uint8Array(12);
      const view = new DataView(bytes.buffer);
      view.setUint32(0, 1, true);
      view.setUint32(4, revision, true);
      return bytes;
    };
    const textOutlines = vi.fn(
      (_document: Uint8Array, _w: number, _h: number, revision: number) =>
        outlinesFor(revision),
    );
    const serializer = {
      resolveFontId: () => 0,
    } as unknown as DeltaSerializerV2;
    const core = {
      layoutSnapshot: () => null,
      textOutlines,
    } as unknown as RenderCoreHost;

    installTextLayoutSource(core, serializer);

    expect(
      resolveOccurrenceTextOutlinesFromSource({ key: 'long', node }),
    ).toEqual({ revision: expect.any(Number), outlines: [] });
    expect(textOutlines).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      300,
      40,
      expect.any(Number),
    );
  });
});

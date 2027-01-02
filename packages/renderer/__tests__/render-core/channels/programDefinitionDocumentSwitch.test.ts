import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { ProgramDefinition } from '@repo/paint';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { YjsProgramRegistry } from '@repo/engine/programs';
import { RenderCoreGraphBinding } from '../../../src/render-core/engine/RenderCoreGraphBinding';
import { encodeProgramDefinition } from '../../../src/render-core/channels/programDefinitionCodec';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { applyDeltaV2ToPool, DecodedPoolV2 } from '../delta/_deltaDecodeV2';

const SOURCE_A = 'half4 main(float2 p) { return half4(1, 0, 0, 1); }';
const SOURCE_B = 'half4 main(float2 p) { return half4(0, 0, 1, 1); }';

function wave(source: string): ProgramDefinition {
  return { id: 'wave', name: 'Wave', role: 'fill', source, inputs: [] };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length > 0) disposers.pop()!();
});

/** One document: a page using program "wave", and its own definition of it. */
function documentWith(defs: readonly ProgramDefinition[]) {
  const graph = createStandaloneSceneGraph();
  graph.addNode(
    createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      fills: {
        fills: [
          {
            paint: { type: 'program', programId: 'wave', inputs: {} },
            opacity: 1,
            visible: true,
          },
        ],
      },
    }),
  );
  const ydoc = new Y.Doc();
  const programs = new YjsProgramRegistry(
    ydoc,
    ydoc.getMap('programs'),
    'test',
  );
  for (const def of defs) programs.upsert(def);
  disposers.push(() => programs.destroy());
  return { graph, programs };
}

describe('program definitions on a document switch', () => {
  it('a same-named program in another document never draws the previous document’s definition', () => {
    const calls: Array<
      | { kind: 'register'; wireId: number; bytes: number[] }
      | { kind: 'unregister'; wireId: number }
      | { kind: 'apply'; buffer: ArrayBuffer }
    > = [];
    const core = {
      applyDeltas(buffer: ArrayBuffer) {
        calls.push({ kind: 'apply', buffer });
        return 0;
      },
      registerProgram(bytes: Uint8Array) {
        calls.push({
          kind: 'register',
          wireId: new DataView(bytes.buffer, bytes.byteOffset).getUint32(
            0,
            true,
          ),
          bytes: [...bytes],
        });
      },
      unregisterProgram(wireId: number) {
        calls.push({ kind: 'unregister', wireId });
      },
    } as unknown as RenderCoreHost;
    const binding = new RenderCoreGraphBinding({
      getCore: () => core,
      isDestroyed: () => false,
      isReloadRequired: () => false,
      markDirty() {},
      requestComposition() {},
      requestRender() {},
      markNodesDirty() {},
      requestSceneStreamFrame() {},
      resetPushMemory() {},
      resolveAssetBytes: () => null,
      signalReloadRequired() {},
    });
    disposers.push(() => binding.destroy());

    const a = documentWith([
      wave(SOURCE_A),
      { ...wave(SOURCE_A), id: 'only-a' },
    ]);
    const b = documentWith([wave(SOURCE_B)]);
    let open: { graph: SceneGraph; programs: YjsProgramRegistry } = a;
    const context = {
      localScene: new LocalScene(a.graph),
      state: {
        getActivePageId: () => 'page',
        getComponentIndex: () => createTestComponentIndex(open.graph),
        getProgramDefinitions: () => open.programs,
      },
      requestRender() {},
    } as unknown as SharedEngineContext;

    binding.initialize(context, a.graph);
    binding.pushDelta();
    const usedWireId = (buffer: ArrayBuffer) => {
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, buffer);
      const shape = pool
        .sortedIds()
        .map((id) => pool.get(id)!)
        .find((s) => s.fills.length > 0)!;
      return (shape.fills[0] as { paint: { program: { wireId: number } } })
        .paint.program.wireId;
    };
    const firstApply = calls.find((c) => c.kind === 'apply')!;
    const waveId = usedWireId((firstApply as { buffer: ArrayBuffer }).buffer);
    const onlyAId = (
      calls.find((c) => c.kind === 'register' && c.wireId !== waveId) as {
        wireId: number;
      }
    ).wireId;

    // Switch to document B: its "wave" is another program under the same wire id.
    calls.length = 0;
    open = b;
    binding.ensureGraph(b.graph);
    binding.pushDelta();

    const kinds = calls.map((c) => c.kind);
    expect(calls.filter((c) => c.kind !== 'apply')).toEqual([
      {
        kind: 'register',
        wireId: waveId,
        bytes: [...encodeProgramDefinition(wave(SOURCE_B), waveId, [0])],
      },
      { kind: 'unregister', wireId: onlyAId },
    ]);
    // Re-registered before the bulk that names it.
    expect(kinds.indexOf('register')).toBeLessThan(kinds.indexOf('apply'));
    const bulk = calls.find((c) => c.kind === 'apply') as {
      buffer: ArrayBuffer;
    };
    expect(usedWireId(bulk.buffer)).toBe(waveId);

    // Document A's registry no longer reaches render-core.
    calls.length = 0;
    a.programs.upsert(wave('half4 main(float2 p) { return half4(0.5); }'));
    expect(calls.filter((c) => c.kind !== 'apply')).toEqual([]);
  });
});

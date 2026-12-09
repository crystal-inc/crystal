import { describe, it, expect } from 'vitest';
import { runFigmaPlugin } from '../../../../src/frontends/facade/figma/figmaFacade';
import {
  nodeId,
  type NodeId,
  type NodeSnapshot,
  type Operation,
} from '../../../../src/ir/operation';
import { solid } from '../../../../src/paint';
import { Unimplemented } from '../../../../src/errors';

/** A `MinimalBackend` fake that records commits and (optionally) seeds a selection. */
function fakeBackend(
  opts: { selection?: string[]; hydrate?: NodeSnapshot[] } = {},
) {
  const committed: { label: string; ops: Operation[] }[] = [];
  const snaps = new Map<NodeId, NodeSnapshot>(
    (opts.hydrate ?? []).map((s) => [s.id, s]),
  );
  let n = 0;
  const backend = {
    hydrate: async (
      ids: readonly NodeId[],
    ): Promise<ReadonlyMap<NodeId, NodeSnapshot>> =>
      new Map(
        ids.flatMap((i) => (snaps.has(i) ? [[i, snaps.get(i)!] as const] : [])),
      ),
    selection: async (): Promise<readonly NodeId[]> =>
      (opts.selection ?? []).map(nodeId),
    commit: async (label: string, ops: Operation[]) => {
      committed.push({ label, ops });
      return [];
    },
    newId: (): NodeId => nodeId(`t${++n}`),
  };
  return { backend, committed };
}

describe('runFigmaPlugin', () => {
  it('records private and shared plugin data exactly once', async () => {
    const { backend, committed } = fakeBackend();
    await runFigmaPlugin(backend, (figma) => {
      const node = figma.createRectangle();
      node.setPluginData('state', 'private');
      node.setSharedPluginData('com.example', 'state', 'shared');
    });
    expect(
      committed[0]!.ops.filter((op) => op.kind === 'set-private-plugin-data'),
    ).toHaveLength(1);
    expect(
      committed[0]!.ops.filter((op) => op.kind === 'set-shared-plugin-data'),
    ).toHaveLength(1);
    expect(
      committed[0]!.ops.find((op) => op.kind === 'set-private-plugin-data'),
    ).not.toHaveProperty('pluginId');
  });

  it('re-shapes figma.* create/set calls into neutral ops (solid fill converts inbound)', async () => {
    const { backend, committed } = fakeBackend();

    await runFigmaPlugin(backend, (figma) => {
      const r = figma.createRectangle();
      r.x = 10;
      r.resize(200, 100);
      r.cornerRadius = 8;
      r.fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }];
    });

    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('figma-plugin');
    const ops = committed[0]!.ops;
    expect(ops).toContainEqual(
      expect.objectContaining({ kind: 'create', nodeKind: 'rect' }),
    );
    expect(ops).toContainEqual(
      expect.objectContaining({ kind: 'set-scalar', prop: 'x', value: 10 }),
    );
    // resize → two scalar sets
    expect(ops).toContainEqual(
      expect.objectContaining({
        kind: 'set-scalar',
        prop: 'width',
        value: 200,
      }),
    );
    expect(ops).toContainEqual(
      expect.objectContaining({
        kind: 'set-scalar',
        prop: 'height',
        value: 100,
      }),
    );
    expect(ops).toContainEqual(
      expect.objectContaining({ kind: 'set-corner', value: 8 }),
    );
    // INBOUND: figma SOLID #ff0000 → neutral solid('#ff0000')
    expect(ops).toContainEqual(
      expect.objectContaining({ kind: 'set-fills', value: [solid('#ff0000')] }),
    );
  });

  it('exposes the figma type string for a created node, derived from its kind', async () => {
    const { backend } = fakeBackend();
    const types = await runFigmaPlugin(backend, (figma) => [
      figma.createRectangle().type,
      figma.createEllipse().type,
      figma.createFrame().type,
      figma.createText().type,
      figma.createLine().type,
    ]);
    expect(types).toEqual(['RECTANGLE', 'ELLIPSE', 'FRAME', 'TEXT', 'LINE']);
  });

  it('converts a GRADIENT_LINEAR figma fill inbound to a neutral linear-gradient op', async () => {
    const { backend, committed } = fakeBackend();

    await runFigmaPlugin(backend, (figma) => {
      const r = figma.createRectangle();
      r.fills = [
        {
          type: 'GRADIENT_LINEAR',
          gradientTransform: [
            [1, 0, 0],
            [0, 1, 0],
          ],
          gradientStops: [
            { position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
            { position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
          ],
        },
      ];
    });

    const fillOp = committed[0]!.ops.find((o) => o.kind === 'set-fills');
    if (fillOp?.kind !== 'set-fills')
      throw new Error('expected a set-fills op');
    expect(fillOp.value).toHaveLength(1);
    const paint = fillOp.value[0]!;
    if (paint.type !== 'linear-gradient')
      throw new Error('expected a neutral linear-gradient');
    expect(paint.angle).toBeCloseTo(90);
    expect(paint.stops).toEqual([
      { color: '#000000', position: 0 },
      { color: '#ffffff', position: 1 },
    ]);
  });

  it('throws Unimplemented for an unmapped figma root API (figma.ui)', async () => {
    const { backend, committed } = fakeBackend();
    await expect(
      runFigmaPlugin(backend, (figma) => {
        void (figma as unknown as { ui: unknown }).ui;
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
    // never reached commit
    expect(committed).toHaveLength(0);
  });

  it('throws Unimplemented for an unmapped node API (node.effects)', async () => {
    const { backend } = fakeBackend();
    await expect(
      runFigmaPlugin(backend, (figma) => {
        const r = figma.createRectangle();
        (r as unknown as { effects: unknown[] }).effects = [];
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
  });

  it('currentPage.selection re-stages the run selection as figma node proxies', async () => {
    const snap: NodeSnapshot = {
      id: nodeId('a'),
      kind: 'rect',
      x: 5,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      name: 'A',
      opacity: 1,
      visible: true,
      locked: false,
    };
    const { backend } = fakeBackend({ selection: ['a'], hydrate: [snap] });

    const names = await runFigmaPlugin(backend, (figma) =>
      figma.currentPage.selection.map((node) => node.name),
    );
    expect(names).toEqual(['A']);
  });

  it('records native tree, grouping, removal, and text writes as one neutral operation each', async () => {
    const { backend, committed } = fakeBackend();

    await runFigmaPlugin(backend, (figma) => {
      const frame = figma.createFrame();
      const first = figma.createRectangle();
      const second = figma.createEllipse();
      frame.appendChild(first);
      frame.insertChild(0, second);
      first.remove();

      const text = figma.createText();
      text.characters = 'Hello';

      const group = figma.group([second, text], figma.currentPage, 0);
      figma.ungroup(group);
    });

    const ops = committed[0]!.ops;
    expect(ops.filter((op) => op.kind === 'place-node')).toEqual([
      expect.objectContaining({ ref: nodeId('t2'), parent: nodeId('t1') }),
      expect.objectContaining({
        ref: nodeId('t3'),
        parent: nodeId('t1'),
        index: 0,
      }),
    ]);
    expect(ops.filter((op) => op.kind === 'remove')).toEqual([
      expect.objectContaining({ ref: nodeId('t2') }),
    ]);
    expect(ops.filter((op) => op.kind === 'set-text')).toEqual([
      expect.objectContaining({ ref: nodeId('t4'), characters: 'Hello' }),
    ]);
    expect(ops.filter((op) => op.kind === 'group')).toEqual([
      expect.objectContaining({
        ref: nodeId('t5'),
        nodes: [nodeId('t3'), nodeId('t4')],
        parent: null,
        index: 0,
      }),
    ]);
    expect(ops.filter((op) => op.kind === 'ungroup')).toEqual([
      expect.objectContaining({ ref: nodeId('t5') }),
    ]);
  });
});

import { describe, it, expect } from 'vitest';
import { runPenpotPlugin } from '../../../../src/frontends/facade/penpot/penpotFacade';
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

describe('runPenpotPlugin', () => {
  it('records private and shared plugin data exactly once', async () => {
    const { backend, committed } = fakeBackend();
    await runPenpotPlugin(backend, (penpot) => {
      const shape = penpot.createRectangle();
      shape.setPluginData('state', 'private');
      shape.setSharedPluginData('com.example', 'state', 'shared');
    });
    expect(
      committed[0]!.ops.filter((op) => op.kind === 'set-private-plugin-data'),
    ).toHaveLength(1);
    expect(
      committed[0]!.ops.filter((op) => op.kind === 'set-shared-plugin-data'),
    ).toHaveLength(1);
  });

  it('re-shapes penpot.* create/set calls into neutral ops (inbound polarity + solid fill converts)', async () => {
    const { backend, committed } = fakeBackend();

    await runPenpotPlugin(backend, (penpot) => {
      const r = penpot.createRectangle();
      r.x = 10;
      r.resize(200, 100);
      r.borderRadius = 8;
      r.hidden = true;
      r.blocked = true;
      r.fills = [{ fillColor: '#ff0000', fillOpacity: 1 }];
    });

    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('penpot-plugin');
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
    // borderRadius → neutral corner
    expect(ops).toContainEqual(
      expect.objectContaining({ kind: 'set-corner', value: 8 }),
    );
    // INBOUND POLARITY: hidden = true → neutral visible set to false
    expect(ops).toContainEqual(
      expect.objectContaining({
        kind: 'set-scalar',
        prop: 'visible',
        value: false,
      }),
    );
    expect(ops).toContainEqual(
      expect.objectContaining({
        kind: 'set-scalar',
        prop: 'locked',
        value: true,
      }),
    );
    // INBOUND: penpot solid #ff0000 → neutral solid('#ff0000')
    expect(ops).toContainEqual(
      expect.objectContaining({ kind: 'set-fills', value: [solid('#ff0000')] }),
    );
  });

  it('converts a linear gradient penpot fill inbound to a neutral linear-gradient op', async () => {
    const { backend, committed } = fakeBackend();

    await runPenpotPlugin(backend, (penpot) => {
      const r = penpot.createRectangle();
      r.fills = [
        {
          fillColorGradient: {
            type: 'linear',
            startX: 0,
            startY: 0.5,
            endX: 1,
            endY: 0.5,
            width: 1,
            stops: [
              { color: '#000000', opacity: 1, offset: 0 },
              { color: '#ffffff', opacity: 1, offset: 1 },
            ],
          },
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
    expect(paint.stops).toEqual([
      { color: '#000000', position: 0 },
      { color: '#ffffff', position: 1 },
    ]);
  });

  it('throws Unimplemented for an unmapped penpot root API (penpot.ui)', async () => {
    const { backend, committed } = fakeBackend();
    await expect(
      runPenpotPlugin(backend, (penpot) => {
        void (penpot as unknown as { ui: unknown }).ui;
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
    // never reached commit
    expect(committed).toHaveLength(0);
  });

  it('throws Unimplemented for an unmapped node API (shape.blur)', async () => {
    const { backend } = fakeBackend();
    await expect(
      runPenpotPlugin(backend, (penpot) => {
        const r = penpot.createRectangle();
        (r as unknown as { blur: number }).blur = 1;
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
  });

  it('reads inbound polarity back: hidden = !visible, blocked = locked', async () => {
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

    const read = await runPenpotPlugin(backend, (penpot) => {
      const node = penpot.selection[0]!;
      return { hidden: node.hidden, blocked: node.blocked, name: node.name };
    });
    expect(read).toEqual({ hidden: false, blocked: false, name: 'A' });
  });

  it('records native tree, grouping, removal, and createText content as one neutral operation each', async () => {
    const { backend, committed } = fakeBackend();

    await runPenpotPlugin(backend, (penpot) => {
      const board = penpot.createBoard();
      const first = penpot.createRectangle();
      const second = penpot.createEllipse();
      board.appendChild(first);
      board.insertChild(0, second);
      first.remove();

      const text = penpot.createText('Hello');
      const group = penpot.group([second, text]);
      penpot.ungroup(group);
    });

    const ops = committed[0]!.ops;
    expect(
      ops.find((op) => op.kind === 'create' && op.ref === nodeId('t1')),
    ).toMatchObject({
      kind: 'create',
      nodeKind: 'frame',
    });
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
    expect(
      ops.filter((op) => op.kind === 'create' && op.ref === nodeId('t4')),
    ).toEqual([
      expect.objectContaining({
        nodeKind: 'text',
        config: expect.objectContaining({ characters: 'Hello' }),
      }),
    ]);
    expect(ops.filter((op) => op.kind === 'group')).toEqual([
      expect.objectContaining({
        ref: nodeId('t5'),
        nodes: [nodeId('t3'), nodeId('t4')],
        parent: null,
      }),
    ]);
    expect(ops.filter((op) => op.kind === 'ungroup')).toEqual([
      expect.objectContaining({ ref: nodeId('t5') }),
    ]);
  });
});

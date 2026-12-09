import { describe, it, expect } from 'vitest';
import {
  createRecorder,
  nodeId,
  HydrationError,
  type NodeSnapshot,
  type Operation,
} from '../src/frontends/universal/recorder';
import { solid, linearGradient } from '../src/paint';
import { colorVariable } from '../src/variable';

const snap = (id: string, over: Partial<NodeSnapshot> = {}): NodeSnapshot => ({
  id: nodeId(id),
  kind: 'rect',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  name: id,
  opacity: 1,
  visible: true,
  locked: false,
  ...over,
});

const setup = (snaps: NodeSnapshot[], selection: string[] = []) => {
  const map = new Map(snaps.map((s) => [s.id, s]));
  let n = 0;
  return createRecorder(map, selection.map(nodeId), () => nodeId(`new-${n++}`));
};

const scalarProps = (ops: Operation[]): string[] =>
  ops.flatMap((o) => (o.kind === 'set-scalar' ? [o.prop] : []));

describe('config-on-create recorder', () => {
  it('createRectangle emits one self-contained config-carrying create op', () => {
    const r = setup([]);
    const rect = r.tx.createRectangle({ x: 10, fills: [solid('#f00')] });
    expect(String(rect.ref)).toBe('new-0');

    const ops = r.drain();
    const head = ops[0]!;
    expect(head).toMatchObject({
      kind: 'create',
      ref: nodeId('new-0'),
      nodeKind: 'rect',
    });
    if (head.kind !== 'create') throw new Error('create expected');
    // defaults live IN the create config (self-contained), not as duplicate set ops
    expect(head.config).toMatchObject({
      x: 10,
      y: 0,
      width: 100,
      height: 100,
      name: 'Rectangle',
    });

    expect(head.config).toMatchObject({ fills: [solid('#f00')] });
    expect(ops).toHaveLength(1);
    expect(scalarProps(ops)).toEqual([]);
  });

  it('read-your-writes: a provided non-scalar (fills) reads back within the closure', () => {
    const r = setup([]);
    const rect = r.tx.createRectangle({ fills: [solid('#0f0')] });
    expect(rect.fills).toEqual([solid('#0f0')]);
    expect(rect.width).toBe(100); // default from resolved config
    expect(rect.strokes).toEqual([]); // unset non-scalar defaults to empty
  });

  it('a post-create scalar assignment pushes a set-scalar and reads back', () => {
    const r = setup([]);
    const rect = r.tx.createRectangle();
    rect.width = 200;
    expect(rect.width).toBe(200);
    expect(r.drain()).toContainEqual({
      kind: 'set-scalar',
      ref: nodeId('new-0'),
      prop: 'width',
      value: 200,
    });
  });

  it('assigning fills pushes a set-fills op and reads back', () => {
    const r = setup([]);
    const rect = r.tx.createRectangle();
    const g = linearGradient({
      angle: 45,
      stops: [
        { color: '#f0f', position: 0 },
        { color: '#0ff', position: 1 },
      ],
    });
    rect.fills = [g];
    expect(rect.fills).toEqual([g]);
    expect(r.drain()).toContainEqual({
      kind: 'set-fills',
      ref: nodeId('new-0'),
      value: [g],
    });
  });

  it('createLine defaults strokes to empty (runtime), no fills op needed', () => {
    const r = setup([]);
    const line = r.tx.createLine({ strokes: [] });
    expect(line.strokes).toEqual([]);
    // fills is absent from the static Staged<'line'> type — see recorder.types.test.ts
  });

  it('node(id): existing scalars are read-your-writes and identity-stable per id', () => {
    const r = setup([snap('a', { name: 'a', width: 10 })], ['a']);
    const a = r.tx.selection[0]!;
    expect(a.name).toBe('a'); // from the snapshot
    a.name = 'renamed';
    expect(a.name).toBe('renamed');
    expect(r.tx.node(nodeId('a')).name).toBe('renamed'); // same buffer, sees the write
    expect(r.drain()).toContainEqual({
      kind: 'set-scalar',
      ref: nodeId('a'),
      prop: 'name',
      value: 'renamed',
    });
  });

  it('reading an un-hydrated node throws HydrationError', () => {
    const r = setup([snap('a')], ['a']);
    expect(() => r.tx.node(nodeId('z'))).toThrowError(HydrationError);
  });

  it('a staged handle is revoked after the closure', () => {
    const r = setup([snap('a')], ['a']);
    const a = r.tx.selection[0]!;
    r.revoke();
    expect(() => a.width).toThrow(); // revoked proxy
  });

  it('setting a truly unknown property is guarded (throws in strict mode)', () => {
    const r = setup([]);
    const rect = r.tx.createRectangle();
    expect(() => {
      (rect as unknown as Record<string, unknown>).nonsense = 1;
    }).toThrow();
    expect(scalarProps(r.drain())).toEqual([]); // nothing recorded
  });

  it('stages variable set and variable creation with action-scoped opaque refs', () => {
    const r = setup([]);
    const set = r.tx.createVariableSet('Core');
    const variable = r.tx.createVariable(
      set,
      'brand.primary',
      colorVariable('#ff00aa'),
    );

    expect(String(set.ref)).toBe('new-0');
    expect(String(variable.ref)).toBe('new-1');
    expect(r.drain()).toEqual([
      { kind: 'create-variable-set', ref: 'new-0', name: 'Core' },
      {
        kind: 'create-variable',
        ref: 'new-1',
        set: 'new-0',
        name: 'brand.primary',
        value: colorVariable('#ff00aa'),
      },
    ]);
  });
});

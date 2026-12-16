import { describe, it, expect } from 'vitest';
import { crystalAdapter } from '../../src/backends/crystal/adapter';
import type { CrystalRichNode } from '../../src/backends/crystal/surface';
import { createFakeCrystal } from '../backends/crystal/_fakeCrystal';
import { nodeId } from '../../src/ir/operation';
import { Unavailable } from '../../src/errors';

/**
 * R1: the RICH read model round-trip. A stub `CrystalSurface`'s host node is
 * mapped by the REAL crystal adapter (host→neutral converters) into the neutral
 * `RichNodeSnapshot`, so fills / strokes / corner / effects / children / parent /
 * characters survive intact, and an unmappable host construct degrades to a
 * typed `Unavailable`, never a silent drop.
 */

/** A fully-populated crystal rich node (all read buckets exercised). */
const richRect: CrystalRichNode = {
  id: 'r1',
  type: 'rect',
  x: 10,
  y: 20,
  width: 100,
  height: 40,
  rotation: 0,
  name: 'Card',
  opacity: 1,
  visible: true,
  locked: false,
  fills: [
    {
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 0.5,
      visible: true,
    },
    {
      paint: {
        type: 'linear-gradient',
        angle: 90,
        stops: [
          { position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
        ],
      },
      opacity: 1,
      visible: true,
    },
  ],
  strokes: [
    {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
      width: 2,
      position: 'inside',
      opacity: 1,
      visible: true,
    },
  ],
  cornerRadius: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 },
  effects: [
    {
      type: 'dropShadow',
      visible: true,
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 2, y: 3 },
      radius: 4,
      spread: 1,
    },
  ],
  blendMode: 'multiply',
  parentId: 'frame1',
  childrenIds: ['c1', 'c2'],
  renderedBounds: { x: 10, y: 20, width: 100, height: 40 },
};

describe('RichNodeSnapshot: host → neutral round-trip via the crystal adapter', () => {
  it('maps fills / strokes / corner / effects / hierarchy through the neutral shape', async () => {
    const fake = createFakeCrystal();
    fake.seedRich(richRect);
    const adapter = crystalAdapter(fake.surface);

    const rich = await adapter.getNodeRich!(nodeId('r1'));
    if (rich === null) throw new Error('expected a rich snapshot');

    // scalar superset
    expect(rich).toMatchObject({
      id: 'r1',
      kind: 'rect',
      x: 10,
      width: 100,
      name: 'Card',
    });

    // fills: solid carries its folded opacity; linear-gradient reads back angle + stops
    expect(rich.fills[0]).toMatchObject({
      type: 'solid',
      color: '#ff0000',
      opacity: 0.5,
    });
    const grad = rich.fills[1]!;
    if (grad.type !== 'linear-gradient')
      throw new Error('expected a linear-gradient fill');
    // Crystal 90deg points down, which is CSS (neutral) 180deg.
    expect(grad.angle).toBe(180);
    expect(grad.stops).toEqual([
      { color: '#000000', position: 0 },
      { color: '#ffffff', position: 1 },
    ]);

    // strokes: solid stroke reads color/width/align/opacity
    expect(rich.strokes).toEqual([
      { color: '#0000ff', width: 2, align: 'inside', opacity: 1 },
    ]);

    // per-corner radius → neutral [tl, tr, br, bl] tuple
    expect(rich.cornerRadius).toEqual([1, 2, 3, 4]);

    // effect: drop shadow with an alpha color folds to #rrggbbaa
    expect(rich.effects).toEqual([
      {
        type: 'dropShadow',
        visible: true,
        color: '#00000080',
        offset: { x: 2, y: 3 },
        radius: 4,
        spread: 1,
      },
    ]);

    // blend + hierarchy
    expect(rich.blendMode).toBe('multiply');
    expect(String(rich.parentId)).toBe('frame1');
    expect(rich.childrenIds.map(String)).toEqual(['c1', 'c2']);
    expect(rich.renderedBounds).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 40,
    });
  });

  it('carries text characters on a text node', async () => {
    const fake = createFakeCrystal();
    fake.seedRich({
      ...richRect,
      id: 't1',
      type: 'text',
      fills: [],
      strokes: [],
      childrenIds: [],
      parentId: null,
      characters: 'hello',
    });
    const adapter = crystalAdapter(fake.surface);

    const rich = await adapter.getNodeRich!(nodeId('t1'));
    expect(rich?.characters).toBe('hello');
    expect(rich?.parentId).toBeNull();
  });

  it('findAll returns the whole tree and honours a neutral filter', async () => {
    const fake = createFakeCrystal();
    fake.seedRich(richRect);
    fake.seedRich({
      ...richRect,
      id: 'e1',
      type: 'ellipse',
      name: 'Dot',
      fills: [],
      strokes: [],
      childrenIds: [],
    });
    const adapter = crystalAdapter(fake.surface);

    const all = await adapter.findAll!();
    expect(all.map((n) => String(n.id)).sort()).toEqual(['e1', 'r1']);

    const ellipses = await adapter.findAll!((n) => n.kind === 'ellipse');
    expect(ellipses.map((n) => String(n.id))).toEqual(['e1']);
  });

  it('getSelectionRich / getPageRoot resolve seeded rich nodes', async () => {
    const fake = createFakeCrystal();
    fake.seedRich(richRect);
    fake.setSelection(['r1']);
    fake.setPageRoot('r1');
    const adapter = crystalAdapter(fake.surface);

    expect(
      (await adapter.getSelectionRich!()).map((n) => String(n.id)),
    ).toEqual(['r1']);
    expect(String((await adapter.getPageRoot!())?.id)).toBe('r1');
    expect(await adapter.getNodeRich!(nodeId('missing'))).toBeNull();
  });

  it('degrades a gradient-painted stroke to a typed Unavailable on read (never silent)', async () => {
    const fake = createFakeCrystal();
    fake.seedRich({
      ...richRect,
      id: 'bad',
      strokes: [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [{ position: 0, color: { r: 0, g: 0, b: 0, a: 1 } }],
          },
          width: 1,
          position: 'center',
          opacity: 1,
          visible: true,
        },
      ],
    });
    const adapter = crystalAdapter(fake.surface);

    await expect(adapter.getNodeRich!(nodeId('bad'))).rejects.toBeInstanceOf(
      Unavailable,
    );
  });
});

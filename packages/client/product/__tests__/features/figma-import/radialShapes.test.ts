import { describe, it, expect } from 'vitest';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';

/**
 * Radial parametric shapes (REGULAR_POLYGON / STAR) round-trip their parametric
 * identity when the point count is within the engine's editable range; otherwise
 * they fall back to the Figma-flattened `fillGeometry` path — never silently.
 */

/** Build a commandsBlob (tag 1=MOVE 2=LINE 0=CLOSE) — mirrors convertPath.test.ts. */
function cmdBlob(...cmds: number[][]): Uint8Array {
  const size = cmds.reduce((n, c) => n + 1 + (c.length - 1) * 4, 0);
  const bytes = new Uint8Array(size);
  const dv = new DataView(bytes.buffer);
  let o = 0;
  for (const [tag, ...fl] of cmds) {
    bytes[o++] = tag!;
    for (const f of fl) {
      dv.setFloat32(o, f, true);
      o += 4;
    }
  }
  return bytes;
}

const pentagonBlob = () =>
  cmdBlob([1, 12, 0], [2, 24, 9], [2, 19, 24], [2, 5, 24], [2, 0, 9], [0]);

describe('.fig import — radial parametric shapes (polygon / star)', () => {
  it('maps a REGULAR_POLYGON with a point count to a parametric polygon node', () => {
    const poly = treeNode('REGULAR_POLYGON', 'Hexagon', {
      size: { x: 40, y: 40 },
      count: 6,
    });
    const { nodes } = convertFigmaTree([poly], [], new Map());
    const node = nodes.find((n) => n.name === 'Hexagon');
    expect(
      node?.type,
      'a polygon with a valid count should stay parametric',
    ).toBe('polygon');
    expect(node?.components.radialShape).toEqual({ pointCount: 6 });
  });

  it('maps a STAR with count + inner scale to a parametric star node (params preserved)', () => {
    const star = treeNode('STAR', 'Star', {
      size: { x: 40, y: 40 },
      count: 5,
      starInnerScale: 0.4,
    });
    const { nodes } = convertFigmaTree([star], [], new Map());
    const node = nodes.find((n) => n.name === 'Star');
    expect(
      node?.type,
      'a star with a valid count + inner scale should stay parametric',
    ).toBe('star');
    expect(node?.components.radialShape).toEqual({
      pointCount: 5,
      innerRatio: 0.4,
    });
  });

  it('imports a STAR whose point count exceeds the parametric maximum as a static path, with a warning', () => {
    const c = createWarningCollector();
    const star = treeNode('STAR', 'Megastar', {
      size: { x: 40, y: 40 },
      count: 72,
      starInnerScale: 0.5,
      fillGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
    });
    const { nodes } = convertFigmaTree(
      [star],
      [{ bytes: pentagonBlob() }],
      new Map(),
      new Map(),
      c.push,
    );
    const node = nodes.find((n) => n.name === 'Megastar');
    expect(
      node?.type,
      'a count above the max must degrade to the flattened path',
    ).toBe('path');
    expect(node?.components.radialShape).toBeUndefined();
    expect(
      c.warnings.some((w) => w.feature === 'Star' && /path/i.test(w.reason)),
      'the parametric-count overflow must be surfaced, never silent',
    ).toBe(true);
  });

  it('keeps the flattened-path fallback (no radial warning) for a radial type with no parametric count', () => {
    const c = createWarningCollector();
    const poly = treeNode('REGULAR_POLYGON', 'Polygon 1', {
      size: { x: 24, y: 24 },
      fillGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
    });
    const { nodes } = convertFigmaTree(
      [poly],
      [{ bytes: pentagonBlob() }],
      new Map(),
      new Map(),
      c.push,
    );
    const node = nodes.find((n) => n.name === 'Polygon 1');
    expect(
      node?.type,
      'no count ⇒ the flattened path is the faithful representation',
    ).toBe('path');
    expect(
      c.warnings.some((w) => w.feature === 'Polygon' || w.feature === 'Star'),
      'a params-absent fallback is not a loss to report',
    ).toBe(false);
  });
});

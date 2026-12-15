import { describe, it, expect } from 'vitest';
import {
  convertPaintToCrystal,
  convertPaintToNeutral,
} from '../../../src/convert/crystal/paint';
import { angleToPenpotPoints } from '../../../src/convert/penpot/gradient';
import { linearGradient } from '../../../src/paint';
import { convertEffectToNeutral } from '../../../src/convert/crystal/effect';
import { crystalRichNodeToNeutral } from '../../../src/backends/crystal/adapter';
import type { DegradeWarning } from '../../../src/degrade';
import type { CrystalRichNode } from '../../../src/backends/crystal/surface';
import { Unavailable } from '../../../src/errors';

describe('crystal program items', () => {
  it('program paint is reported Unavailable', () => {
    const read = () =>
      convertPaintToNeutral({ type: 'program', programId: 'p', inputs: {} });
    expect(read).toThrow(Unavailable);
    expect(read).toThrow(/program/);
  });

  it('program effect is reported Unavailable', () => {
    const read = () =>
      convertEffectToNeutral({
        type: 'program',
        programId: 'p',
        inputs: {},
        visible: true,
      });
    expect(read).toThrow(Unavailable);
  });

  it('reading a node omits program items with a DegradeWarning each and does not throw', () => {
    const node = {
      id: 'n1',
      type: 'rect',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      name: 'N',
      opacity: 1,
      visible: true,
      locked: false,
      fills: [
        {
          paint: { type: 'program', programId: 'glow', inputs: {} },
          opacity: 1,
          visible: true,
        },
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
      strokes: [],
      effects: [
        { type: 'program', programId: 'ripple', inputs: {}, visible: true },
        { type: 'dropShadow', visible: true, radius: 4 },
      ],
      blendMode: 'normal',
      parentId: null,
      childrenIds: [],
    } as unknown as CrystalRichNode;
    const warnings: DegradeWarning[] = [];
    const rich = crystalRichNodeToNeutral(node, (w) => warnings.push(w));
    expect(rich.fills).toHaveLength(1);
    expect(rich.fills[0]).toMatchObject({ type: 'solid' });
    expect(rich.effects).toHaveLength(1);
    expect(rich.effects[0]).toMatchObject({ type: 'dropShadow' });
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatchObject({
      field: 'programItem',
      host: 'crystal',
    });
    expect(warnings[0]!.reason).toContain('glow');
    expect(warnings[1]!.reason).toContain('ripple');
    expect(warnings[1]!.reason).toContain('not exposed to plugins');
  });
});

describe('crystal node blend mode read', () => {
  const nodeWith = (blendMode: string) =>
    ({
      id: 'n1',
      type: 'rect',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      name: 'N',
      opacity: 1,
      visible: true,
      locked: false,
      fills: [],
      strokes: [],
      effects: [],
      blendMode,
      parentId: null,
      childrenIds: [],
    }) as unknown as CrystalRichNode;

  it('reads a neutral blend mode as is', () => {
    expect(crystalRichNodeToNeutral(nodeWith('multiply')).blendMode).toBe(
      'multiply',
    );
  });

  it.each(['linear-dodge', 'linear-burn'])(
    'reports crystal-only %s as Unavailable instead of a value it cannot write back',
    (mode) => {
      const read = crystalRichNodeToNeutral(nodeWith(mode));
      expect(() => read.blendMode).toThrow(Unavailable);
    },
  );
});

describe('crystal linear-gradient angle', () => {
  // Crystal draws a linear gradient along (cos θ, sin θ) in y-down space
  // (render-core render/paints/shaders.rs); Penpot along its end - start points.
  it.each([0, 45, 90, 180, 270])(
    'neutral %d° points the same way on crystal as on penpot',
    (angle) => {
      const paint = linearGradient({
        angle,
        stops: [
          { color: '#000000', position: 0 },
          { color: '#ffffff', position: 1 },
        ],
      });
      const crystal = convertPaintToCrystal(paint);
      if (crystal.type !== 'linear-gradient') throw new Error('not linear');
      const radians = (crystal.angle * Math.PI) / 180;
      const p = angleToPenpotPoints(angle);
      expect(Math.cos(radians)).toBeCloseTo(p.endX - p.startX, 9);
      expect(Math.sin(radians)).toBeCloseTo(p.endY - p.startY, 9);
      expect(convertPaintToNeutral(crystal)).toEqual(paint);
    },
  );
});

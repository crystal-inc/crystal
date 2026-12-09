import { describe, it, expect } from 'vitest';
import { convertPaintToNeutral } from '../../../src/convert/crystal/paint';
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

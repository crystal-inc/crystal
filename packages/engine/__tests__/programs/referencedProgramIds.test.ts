import { describe, expect, it } from 'vitest';
import { referencedProgramIds } from '../../src/programs';

const usage = (programId: string) => ({
  type: 'program',
  programId,
  inputs: {},
});

describe('referencedProgramIds', () => {
  it('collects program ids from fills, strokes, effects and instance override values once each', () => {
    const nodes = [
      {
        components: {
          fills: {
            fills: [{ paint: usage('fill') }, { paint: { type: 'solid' } }],
          },
          strokes: { strokes: [{ paint: usage('stroke') }] },
          effects: {
            effects: [
              { ...usage('effect'), visible: true },
              { type: 'blur', radius: 2 },
            ],
          },
        },
      },
      {
        components: {
          fills: { fills: [{ paint: usage('fill') }] },
          instanceOverrides: {
            properties: [
              {
                layerPath: ['layer'],
                property: { kind: 'collection' },
                value: { kind: 'value', value: [{ paint: usage('override') }] },
              },
            ],
          },
        },
      },
      { components: {} },
    ] as never;
    expect([...referencedProgramIds(nodes)]).toEqual([
      'fill',
      'stroke',
      'effect',
      'override',
    ]);
  });

  it('answers nothing for nodes that use no program', () => {
    expect(
      referencedProgramIds([
        { components: { fills: { fills: [{ paint: { type: 'solid' } }] } } },
      ] as never).size,
    ).toBe(0);
  });
});

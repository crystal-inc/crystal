import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { preparePropertySource } from '../../../src/tokens/preparePropertySource';

it.prop([
  fc.integer({ min: 1, max: 200 }),
  fc.integer({ min: 1, max: 64 }),
  fc.constantFrom('rem', 'em'),
])(
  'uses the document base font size for every rem/em materialization',
  (amount, baseFontSize, unit) => {
    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: 'card' },
      bindingTarget: { kind: 'transform', field: 'width' },
      authoredSource: `${amount}${unit}`,
      tokenSnapshot: { values: new Map() },
      environment: { baseFontSize },
    });

    expect(result).toMatchObject({
      ok: true,
      value: { resolvedValue: amount * baseFontSize },
    });
  },
);

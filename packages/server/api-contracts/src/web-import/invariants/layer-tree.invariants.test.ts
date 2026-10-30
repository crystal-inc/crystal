import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { WebImportLayerTreeSchema } from '../layer-tree';

it.prop([
  fc.record({
    sourceKey: fc.integer({ min: 0, max: 1_000_000 }),
    domId: fc.string({ minLength: 1, maxLength: 128 }),
    href: fc.webUrl(),
    documentUrl: fc.webUrl(),
    position: fc.record({
      kind: fc.constantFrom('fixed', 'sticky'),
      top: fc.integer({ min: 0, max: 1000 }),
      containerSourceKey: fc.integer({ min: 0, max: 1_000_000 }),
      containerBottom: fc.integer({ min: -100_000, max: 100_000 }),
    }),
    unsupported: fc.array(fc.string({ minLength: 1, maxLength: 128 }), {
      maxLength: 8,
    }),
    states: fc.array(
      fc.record({
        hover: fc.boolean(),
        active: fc.boolean(),
        focusVisible: fc.boolean(),
        opacity: fc.integer({ min: 0, max: 100 }).map((value) => value / 100),
        transform: fc.tuple(
          ...Array.from({ length: 6 }, () =>
            fc.integer({ min: -1000, max: 1000 }),
          ),
        ),
        transformOrigin: fc.tuple(
          fc.integer({ min: -1000, max: 1000 }),
          fc.integer({ min: -1000, max: 1000 }),
        ),
      }),
      { maxLength: 7 },
    ),
  }),
])(
  'preserves bounded declarative interaction metadata through JSON transport',
  (interaction) => {
    const tree = {
      root: {
        kind: 'rect',
        name: 'Link',
        rect: { x: 0, y: 0, width: 20, height: 20 },
        interaction,
      },
    };
    const parsed = WebImportLayerTreeSchema.parse(
      JSON.parse(JSON.stringify(tree)),
    );
    expect(parsed.root.interaction).toEqual(interaction);
  },
);

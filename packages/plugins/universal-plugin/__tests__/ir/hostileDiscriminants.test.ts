import { describe, it, expect } from 'vitest';
import { createFigmaBackend } from '../../src/backends/figma';
import { createPenpotBackend } from '../../src/backends/penpot';
import { createCrystalBackend } from '../../src/backends/crystal';
import type { HostBackend } from '../../src/backends/HostBackend';
import { InvalidOpError } from '../../src/ir/validate';
import { nodeId, type Operation } from '../../src/ir/operation';
import type { LayoutGrid } from '../../src/layoutGrid';
import type { Stroke } from '../../src/stroke';
import { createFakeFigma } from '../../src/testing/fakeFigma';
import { createFakePenpot } from '../backends/penpot/_fakePenpot';
import { createFakeCrystal } from '../backends/crystal/_fakeCrystal';

/**
 * A word the neutral model's own union does not contain, arriving in a field
 * whose TYPE says it must.
 *
 * `validateOps` used to type-check a stroke's and a layout grid's payload —
 * "is it an array", "is `pattern` a string" — and never check the words
 * themselves against the closed sets they are declared as. The declaration is a
 * claim about data this SDK never compiled: an op can be built by a JavaScript
 * plugin, or by a TypeScript one that reached for a cast, and both are ordinary
 * ways to use a published SDK.
 *
 * Two flavours, because they failed differently and only one of them was loud:
 *
 * - An ORDINARY unknown word missed the per-host table and left `undefined`
 *   where a translation belonged. On figma that is `undefined.figma`, a
 *   `TypeError` raised out of a converter in the middle of a batch, naming our
 *   internals rather than the author's op.
 * - A word naming a member of `Object.prototype` was worse and silent: the
 *   plain-object table answered with a truthy `Function`, reading `.figma` off
 *   it gave `undefined`, and the host was handed `strokeAlign: undefined` with
 *   nothing raised anywhere. Penpot's `switch (align)` carries no `default`, so
 *   it fell out returning `undefined` for the very same input; crystal passes the
 *   word through verbatim, so a stroke was written into the document with a
 *   position enum nothing in the product defines.
 *
 * Every case below therefore asserts BOTH halves: the named refusal, and that
 * the host holds nothing. The second is what tells a silent write from a
 * refusal, and it is the assertion that fails if the gate is removed.
 */
const HOSTILE_WORDS = ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'nope'] as const;

const SEED_RECT = {
  type: 'rect',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  name: 'a',
  opacity: 1,
  visible: true,
  locked: false,
} as const;

interface HostFixture {
  readonly backend: HostBackend;
  /** A node that already exists on the host, so a stroke op has a real target. */
  readonly ref: ReturnType<typeof nodeId>;
  /** A container that already exists, because only a container can hold a layout grid. */
  readonly containerRef: ReturnType<typeof nodeId>;
  /** Whatever the host would hold if a hostile value had been written to either. */
  written(): unknown;
}

const HOSTS: readonly { readonly host: string; readonly build: () => HostFixture }[] = [
  {
    host: 'figma',
    build: () => {
      const fake = createFakeFigma();
      const seed = fake.makeNode('RECTANGLE');
      const frame = fake.makeNode('FRAME');
      return {
        backend: createFigmaBackend(fake.figma),
        ref: nodeId(seed.id),
        containerRef: nodeId(frame.id),
        written: () => ({
          strokes: seed.strokes,
          strokeAlign: seed.strokeAlign,
          layoutGrids: frame.layoutGrids,
        }),
      };
    },
  },
  {
    host: 'penpot',
    build: () => {
      const { penpot, makeShape } = createFakePenpot();
      const seed = makeShape('rectangle');
      const board = makeShape('board');
      return {
        backend: createPenpotBackend(penpot),
        ref: nodeId(seed.id),
        containerRef: nodeId(board.id),
        // `guides` is a board-only field the adapter writes onto the handle; the
        // fake shape does not declare it until something does.
        written: () => ({ strokes: seed.strokes, guides: (board as { guides?: unknown }).guides }),
      };
    },
  },
  {
    host: 'crystal',
    build: () => {
      const fake = createFakeCrystal();
      fake.seed({ id: 'a', ...SEED_RECT });
      fake.seed({ id: 'f', ...SEED_RECT, type: 'frame' });
      return {
        backend: createCrystalBackend(fake.surface),
        ref: nodeId('a'),
        containerRef: nodeId('f'),
        // An edit to an existing crystal node flushes as `updateComponent`, so a
        // write that happened is visible here and one that did not leaves the
        // list empty.
        written: () => fake.updateComponentCalls,
      };
    },
  },
];

/** A stroke that is entirely well-formed apart from the one word under test. */
const strokeWith = (overrides: Partial<Stroke>): Stroke => ({
  color: '#000000',
  width: 1,
  ...overrides,
});

/** A grid that is entirely well-formed apart from the one word under test. */
const gridWith = (overrides: Partial<LayoutGrid>): LayoutGrid => ({
  pattern: 'columns',
  visible: true,
  color: '#000000',
  count: 3,
  size: 40,
  gutter: 8,
  margin: 16,
  alignment: 'stretch',
  ...overrides,
});

describe('a set-strokes carrying an align outside the neutral three', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] refuses it by name, and writes nothing`, async () => {
      for (const word of HOSTILE_WORDS) {
        const fixture = build();
        const untouched = structuredClone(fixture.written());
        const ops: Operation[] = [
          { kind: 'set-strokes', ref: fixture.ref, value: [strokeWith({ align: word as Stroke['align'] })] },
        ];

        await expect(
          fixture.backend.commit('hostile stroke align', ops),
          `align "${word}" was not refused`,
        ).rejects.toThrow(InvalidOpError);
        expect(fixture.written(), `align "${word}" reached the host`).toEqual(untouched);
      }
    });
  }
});

describe('a set-strokes carrying a dash cap outside the neutral three', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] refuses it by name, and writes nothing`, async () => {
      for (const word of HOSTILE_WORDS) {
        const fixture = build();
        const untouched = structuredClone(fixture.written());
        const ops: Operation[] = [
          {
            kind: 'set-strokes',
            ref: fixture.ref,
            // Dashed, because a cap rides only on a stroke that actually dashes.
            value: [strokeWith({ dashPattern: [4, 2], dashCap: word as Stroke['dashCap'] })],
          },
        ];

        await expect(
          fixture.backend.commit('hostile dash cap', ops),
          `dashCap "${word}" was not refused`,
        ).rejects.toThrow(InvalidOpError);
        expect(fixture.written(), `dashCap "${word}" reached the host`).toEqual(untouched);
      }
    });
  }
});

describe('a set-layout-grids carrying a pattern or an alignment outside the neutral set', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] refuses either by name, and writes nothing`, async () => {
      for (const word of HOSTILE_WORDS) {
        for (const grid of [
          gridWith({ pattern: word as LayoutGrid['pattern'] }),
          gridWith({ alignment: word as LayoutGrid['alignment'] }),
        ]) {
          const fixture = build();
          const untouched = structuredClone(fixture.written());
          const ops: Operation[] = [{ kind: 'set-layout-grids', ref: fixture.containerRef, value: [grid] }];

          await expect(
            fixture.backend.commit('hostile grid', ops),
            `grid word "${word}" was not refused`,
          ).rejects.toThrow(InvalidOpError);
          expect(fixture.written(), `grid word "${word}" reached the host`).toEqual(untouched);
        }
      }
    });
  }
});

/**
 * The gate must refuse the word and nothing else. A stroke and a grid spelled
 * the way the neutral model spells them still has to cross, or the fix would
 * have closed a door that was open — which is how a validator becomes something
 * people route around.
 */
describe('the gate did not close a door that was open', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] still writes every neutral align, cap, pattern and alignment`, async () => {
      for (const align of ['inside', 'outside', 'center'] as const) {
        const fixture = build();
        await fixture.backend.commit('aligned stroke', [
          { kind: 'set-strokes', ref: fixture.ref, value: [strokeWith({ align })] },
        ]);
      }
      for (const dashCap of ['butt', 'round', 'square'] as const) {
        const fixture = build();
        await fixture.backend.commit('dashed stroke', [
          { kind: 'set-strokes', ref: fixture.ref, value: [strokeWith({ dashPattern: [4, 2], dashCap })] },
        ]);
      }
      for (const pattern of ['columns', 'rows', 'grid'] as const) {
        for (const alignment of ['min', 'max', 'center', 'stretch'] as const) {
          const fixture = build();
          await fixture.backend.commit('grid', [
            { kind: 'set-layout-grids', ref: fixture.containerRef, value: [gridWith({ pattern, alignment })] },
          ]);
        }
      }
    });
  }
});

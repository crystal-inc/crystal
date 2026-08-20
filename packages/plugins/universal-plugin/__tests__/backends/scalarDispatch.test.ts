import { describe, it, expect } from 'vitest';
import { createFigmaBackend } from '../../src/backends/figma';
import { createPenpotBackend } from '../../src/backends/penpot';
import { createCrystalBackend } from '../../src/backends/crystal';
import { Unavailable } from '../../src/errors';
import { nodeId, type Operation } from '../../src/ir/operation';
import type { HostBackend } from '../../src/backends/HostBackend';
import { createFakeFigma } from '../../src/testing/fakeFigma';
import { createFakePenpot } from './penpot/_fakePenpot';
import { createFakeCrystal } from './crystal/_fakeCrystal';

/**
 * A scalar prop that names a member of `Object.prototype`.
 *
 * `validateOps` type-checks a `set-scalar`'s VALUE against the number/string/
 * boolean sets, but it never checks the PROP for membership — unlike
 * `create.nodeKind`, which is `Set`-gated. So an arbitrary string reaches each
 * adapter's dispatch table, and every one of those tables was a plain object.
 *
 * The contract each adapter states directly above its own lookup is that an
 * unmapped scalar throws a typed `Unavailable` "instead of writing garbage". A
 * prototype name is the one input for which that was untrue, and it was untrue
 * in three different ways:
 *
 * - **figma and penpot** resolved a `Function` off the prototype, the `if
 *   (!setter)` guard passed, and the function was called AS the setter with
 *   `(node, value)`. `Object.prototype.toString` returns a string and discards
 *   both arguments, so the write was silently dropped — the exact outcome the
 *   `Unavailable` exists to prevent, reached through the guard meant to prevent
 *   it.
 * - **crystal** is worse. Its table returns a route rather than a writer, so
 *   `route.component` and `route.key` were both `undefined` and the value was
 *   written into a component named by the STRING `"undefined"`, under a key of
 *   the same name. Real data, in a fabricated place.
 *
 * And because the atomic pre-flight resolves through the same table, both passes
 * agreed on the wrong answer — which is precisely the guarantee the two-pass
 * design exists to provide.
 */
const PROTOTYPE_PROPS = [
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__proto__',
] as const;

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
  /** A node that already exists on the host, so the scalar has a real target. */
  readonly ref: ReturnType<typeof nodeId>;
  /** `x` as the host currently holds it — the value a dropped write leaves alone. */
  x(): number | undefined;
}

const HOSTS: readonly { readonly host: string; readonly build: () => HostFixture }[] = [
  {
    host: 'figma',
    build: () => {
      const fake = createFakeFigma();
      const seed = fake.makeNode('RECTANGLE');
      seed.x = 1;
      return { backend: createFigmaBackend(fake.figma), ref: nodeId(seed.id), x: () => seed.x };
    },
  },
  {
    host: 'penpot',
    build: () => {
      const { penpot, makeShape } = createFakePenpot();
      const seed = makeShape('rectangle');
      seed.x = 1;
      return { backend: createPenpotBackend(penpot), ref: nodeId(seed.id), x: () => seed.x };
    },
  },
  {
    host: 'crystal',
    build: () => {
      const fake = createFakeCrystal();
      fake.seed({ id: 'a', ...SEED_RECT });
      return {
        backend: createCrystalBackend(fake.surface),
        ref: nodeId('a'),
        // An edit to an EXISTING crystal node is buffered and flushed as an
        // `updateComponent`, so the route the table resolved is visible here as
        // the call's `key` — which is what makes the fabricated one visible too.
        x: () =>
          fake.updateComponentCalls.find((call) => call.key === 'transform')?.patch.x as number | undefined,
      };
    },
  },
];

describe('a set-scalar naming a prop off Object.prototype', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] refuses every prototype name with a typed Unavailable`, async () => {
      for (const prop of PROTOTYPE_PROPS) {
        const fixture = build();
        const ops: Operation[] = [{ kind: 'set-scalar', ref: fixture.ref, prop, value: 42 }];

        await expect(
          fixture.backend.commit('hostile scalar', ops),
          `prop "${prop}" was not refused`,
        ).rejects.toThrow(Unavailable);
      }
    });
  }
});

/**
 * The crystal half deserves its own case, because "was not refused" understates
 * what happened there: the value did not vanish, it landed.
 */
describe('the crystal route table', () => {
  it('writes nothing into a component named after an unresolved route', async () => {
    for (const prop of PROTOTYPE_PROPS) {
      const fake = createFakeCrystal();
      fake.seed({ id: 'a', ...SEED_RECT });
      const backend = createCrystalBackend(fake.surface);

      await expect(
        backend.commit('hostile scalar', [{ kind: 'set-scalar', ref: nodeId('a'), prop, value: 42 }]),
      ).rejects.toThrow(Unavailable);

      // `undefined` as a literal component name is what a resolved-but-empty
      // route stringifies to, and it is the tell that the lookup answered with a
      // prototype member rather than with a route.
      expect(
        fake.updateComponentCalls.map((call) => call.key),
        `prop "${prop}" fabricated a component`,
      ).not.toContain('undefined');
    }
  });
});

describe('the fix did not close a door that was open', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] still writes a mapped scalar, and still refuses an ordinary unmapped one`, async () => {
      const mapped = build();
      await mapped.backend.commit('move', [{ kind: 'set-scalar', ref: mapped.ref, prop: 'x', value: 42 }]);
      expect(mapped.x()).toBe(42);

      const unmapped = build();
      await expect(
        unmapped.backend.commit('type', [
          { kind: 'set-scalar', ref: unmapped.ref, prop: 'characters', value: 'hi' },
        ]),
      ).rejects.toThrow(Unavailable);
    });
  }
});

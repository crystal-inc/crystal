import { describe, it, expect } from 'vitest';
import { createFigmaBackend } from '../../src/backends/figma';
import { createPenpotBackend } from '../../src/backends/penpot';
import { createCrystalBackend } from '../../src/backends/crystal';
import { createUniversal } from '../../src/frontends/universal/universal';
import { Unavailable } from '../../src/errors';
import { nodeId, type Operation } from '../../src/ir/operation';
import { NEUTRAL_BLEND_MODES, type BlendMode } from '../../src/blendMode';
import { neutralBlendModeToFigma } from '../../src/convert/figma';
import type { HostBackend } from '../../src/backends/HostBackend';
import { createFakeFigma } from './figma/_fakeFigma';
import { createFakePenpot } from './penpot/_fakePenpot';
import { createFakeCrystal } from './crystal/_fakeCrystal';

/**
 * Fix A3 — a blend mode OUTSIDE the neutral 16 (Figma has `PLUS_LIGHTER` etc.) has
 * no faithful neutral target. Figma already threw on it; penpot + crystal wrote it
 * SILENTLY, and the atomic pre-flight was VALUE-FREE so a bad value only surfaced
 * mid-apply (after earlier writes in the same commit had already landed). This
 * suite pins the day-0-clean behaviour: an out-of-16 value throws a typed
 * `Unavailable` on ALL THREE hosts (never silent), is caught in PRE-FLIGHT (so a
 * valid write sharing the commit never partially lands), and every one of the 16
 * legitimate modes still maps + lands (the validator must not over-reject).
 */

const last = <T>(a: readonly T[]): T | undefined => a[a.length - 1];

/** A real CSS blend mode Figma exposes but the neutral vocabulary deliberately does NOT model. */
const OUT_OF_16 = 'plus-lighter';

interface HostFixture {
  backend: HostBackend;
  /** How many nodes the host has materialized (0 == nothing written). */
  nodeCount(): number;
  /** The blend mode that lands on the host for a neutral mode (Figma UPPERCASEs; penpot/crystal identity). */
  landedFor(mode: BlendMode): string;
  /** The blend mode currently on the last materialized node. */
  lastBlendMode(): string | undefined;
}

const HOSTS: readonly { host: string; build: () => HostFixture }[] = [
  {
    host: 'figma',
    build: () => {
      const f = createFakeFigma();
      return {
        backend: createFigmaBackend(f.figma),
        nodeCount: () => f.page.children.length,
        landedFor: (mode) => neutralBlendModeToFigma(mode),
        lastBlendMode: () => last(f.page.children)?.blendMode,
      };
    },
  },
  {
    host: 'penpot',
    build: () => {
      const p = createFakePenpot();
      return {
        backend: createPenpotBackend(p.penpot),
        nodeCount: () => p.page.children.length,
        landedFor: (mode) => mode,
        lastBlendMode: () => last(p.page.children)?.blendMode,
      };
    },
  },
  {
    host: 'crystal',
    build: () => {
      const g = createFakeCrystal();
      return {
        backend: createCrystalBackend(g.surface),
        nodeCount: () => g.nodes.length,
        landedFor: (mode) => mode,
        lastBlendMode: () =>
          (
            last(g.nodes)?.components.appearance as
              | { blendMode?: string }
              | undefined
          )?.blendMode,
      };
    },
  },
];

describe('Fix A3 — an out-of-16 blendMode value is NEVER written silently (throws on every host)', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] a set-scalar blendMode "${OUT_OF_16}" throws Unavailable and materializes no node`, async () => {
      const fx = build();
      const ref = nodeId('r-1');
      const ops: Operation[] = [
        { kind: 'create', ref, nodeKind: 'rect', config: {} },
        { kind: 'set-scalar', ref, prop: 'blendMode', value: OUT_OF_16 },
      ];

      await expect(fx.backend.commit('bad blend', ops)).rejects.toThrow(
        Unavailable,
      );
      // Atomic pre-flight rejected the WHOLE stream before the create mutated.
      expect(fx.nodeCount()).toBe(0);
    });
  }
});

describe('Fix A3 — the bad value is caught in PRE-FLIGHT: a valid write in the same commit never partially lands', () => {
  it('[figma] a scalar written BEFORE the bad blendMode does NOT land (pre-flight rejects the whole commit)', async () => {
    const f = createFakeFigma();
    const seed = f.makeNode('RECTANGLE');
    seed.x = 1;
    const backend = createFigmaBackend(f.figma);
    const id = nodeId(seed.id);
    const ops: Operation[] = [
      { kind: 'set-scalar', ref: id, prop: 'x', value: 42 },
      { kind: 'set-scalar', ref: id, prop: 'blendMode', value: OUT_OF_16 },
    ];

    await expect(backend.commit('edit', ops)).rejects.toThrow(Unavailable);
    // Value-FREE pre-flight would have applied x=42 then thrown mid-apply (partial).
    expect(seed.x).toBe(1);
  });

  it('[penpot] a scalar written BEFORE the bad blendMode does NOT land (pre-flight rejects the whole commit)', async () => {
    const { penpot, makeShape } = createFakePenpot();
    const seed = makeShape('rectangle'); // registered via getShapeById (resolveExisting)
    seed.x = 1;
    const backend = createPenpotBackend(penpot);
    const id = nodeId(seed.id);
    const ops: Operation[] = [
      { kind: 'set-scalar', ref: id, prop: 'x', value: 42 },
      { kind: 'set-scalar', ref: id, prop: 'blendMode', value: OUT_OF_16 },
    ];

    await expect(backend.commit('edit', ops)).rejects.toThrow(Unavailable);
    expect(seed.x).toBe(1);
  });

  it('[crystal] a buffered scalar edit never reaches the surface (pre-flight rejects; flush never runs)', async () => {
    const g = createFakeCrystal();
    g.seed({
      id: 'a',
      type: 'rect',
      x: 1,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      name: 'a',
      opacity: 1,
      visible: true,
      locked: false,
    });
    const backend = createCrystalBackend(g.surface);
    const id = nodeId('a');
    const ops: Operation[] = [
      { kind: 'set-scalar', ref: id, prop: 'x', value: 42 },
      { kind: 'set-scalar', ref: id, prop: 'blendMode', value: OUT_OF_16 },
    ];

    await expect(backend.commit('edit', ops)).rejects.toThrow(Unavailable);
    // Deferred host: pre-flight throwing means the apply/flush pass never ran, so
    // no updateComponent (and no node) ever reached the surface.
    expect(g.updateComponentCalls.length).toBe(0);
    expect(g.nodes.length).toBe(0);
  });
});

describe('linear-burn — a real crystal/render-core mode OUTSIDE the neutral 16 → LOUD degrade (never silent)', () => {
  // `linear-burn` (like its sibling `linear-dodge`) is a first-class crystal blend
  // that render-core paints via a custom SkSL blender, but it has no faithful
  // target in the SDK's neutral 16-CSS vocabulary. It must degrade to a typed
  // `Unavailable` on every host — never a silent write. The neutral set is NOT
  // expanded to hold it (honest degrade is the correct contract).
  for (const { host, build } of HOSTS) {
    it(`[${host}] a set-scalar blendMode "linear-burn" throws Unavailable and materializes no node`, async () => {
      const fx = build();
      const ref = nodeId('lb-1');
      const ops: Operation[] = [
        { kind: 'create', ref, nodeKind: 'rect', config: {} },
        { kind: 'set-scalar', ref, prop: 'blendMode', value: 'linear-burn' },
      ];

      await expect(fx.backend.commit('linear-burn blend', ops)).rejects.toThrow(
        Unavailable,
      );
      expect(fx.nodeCount()).toBe(0);
    });
  }
});

describe('Fix A3 — all 16 valid neutral blend modes still map + land on every host (regression guard)', () => {
  for (const { host, build } of HOSTS) {
    it(`[${host}] every neutral blend mode writes without throwing and lands the host value`, async () => {
      for (const mode of NEUTRAL_BLEND_MODES) {
        const fx = build();
        await createUniversal(fx.backend).createRectangle({ blendMode: mode });
        expect(fx.lastBlendMode()).toBe(fx.landedFor(mode));
      }
    });
  }
});

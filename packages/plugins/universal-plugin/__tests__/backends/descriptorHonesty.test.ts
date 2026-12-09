import { describe, it, expect } from 'vitest';
import { createFigmaBackend } from '../../src/backends/figma';
import { createPenpotBackend } from '../../src/backends/penpot';
import { createCrystalBackend } from '../../src/backends/crystal';
import { createUniversal } from '../../src/frontends/universal/universal';
import { cap } from '../../src/capabilities';
import { Unavailable } from '../../src/errors';
import { nodeId, type Operation } from '../../src/ir/operation';
import type { LayoutGrid } from '../../src/layoutGrid';
import { linearGradient } from '../../src/paint';
import { stroke } from '../../src/stroke';
import { effect } from '../../src/effect';
import type { CrystalEffect } from '../../src/backends/crystal/surface';
import type { DegradeWarning } from '../../src/degrade';
import type { HostBackend } from '../../src/backends/HostBackend';
import { createFakeFigma } from './figma/_fakeFigma';
import { createFakePenpot } from './penpot/_fakePenpot';
import { createFakeCrystal, type RecordedNode } from './crystal/_fakeCrystal';

/**
 * FIRST-PRINCIPLES adapter-honesty audit against the REAL adapters (real adapter +
 * shared engine over each host's in-memory fake) — NOT the permissive
 * `__tests__/_fakeBackend.ts`, whose `set-scalar` handler is `nd[op.prop] = value`
 * (sets ANY scalar, never validates). That leniency is exactly what masked the
 * `text.characters` write bug a reviewer caught.
 *
 * `node.blendMode` and `node.clipContent` are BOTH tier `core`, op `set-scalar`,
 * hosts all `map` — a REAL, achievable capability, NOT a lie: every host natively
 * exposes a settable blend mode (`MinimalBlendMixin.blendMode` / penpot
 * `ShapeBase.blendMode` / crystal `AppearanceComponent.blendMode`) and a settable
 * frame/board clip toggle (`BaseFrameMixin.clipsContent` / penpot `Board.clipContent`
 * / crystal `ChildrenComponent.clipContent`). These probes hold the descriptor
 * HONEST: the advertised write must actually SUCCEED on all three hosts and land
 * the value — and the container-only `clipContent` write must throw a typed
 * `Unavailable` on a NON-container (never a silent no-op).
 */
const last = <T>(arr: readonly T[]): T | undefined => arr[arr.length - 1];

/** A recorded crystal node's buffered component bag, typed for readback (fake stores `Record<string, unknown>`). */
const crystalComps = (
  node: RecordedNode | undefined,
): {
  appearance?: Record<string, unknown>;
  children?: Record<string, unknown>;
} =>
  (node?.components ?? {}) as {
    appearance?: Record<string, unknown>;
    children?: Record<string, unknown>;
  };

interface HostProbe {
  host: string;
  /** The value that lands on the host node for neutral `blendMode: 'multiply'` (Figma UPPERCASES). */
  expectedBlend: string;
  build: () => {
    backend: HostBackend;
    lastBlendMode(): string | undefined;
    lastClipContent(): boolean | undefined;
  };
}

const PROBES: readonly HostProbe[] = [
  {
    host: 'figma',
    expectedBlend: 'MULTIPLY',
    build: () => {
      const f = createFakeFigma();
      return {
        backend: createFigmaBackend(f.figma),
        lastBlendMode: () => last(f.page.children)?.blendMode,
        lastClipContent: () => last(f.page.children)?.clipsContent,
      };
    },
  },
  {
    host: 'penpot',
    expectedBlend: 'multiply',
    build: () => {
      const p = createFakePenpot();
      return {
        backend: createPenpotBackend(p.penpot),
        lastBlendMode: () => last(p.page.children)?.blendMode,
        lastClipContent: () => last(p.page.children)?.clipContent,
      };
    },
  },
  {
    host: 'crystal',
    expectedBlend: 'multiply',
    build: () => {
      const g = createFakeCrystal();
      return {
        backend: createCrystalBackend(g.surface),
        lastBlendMode: () =>
          crystalComps(last(g.nodes)).appearance?.blendMode as
            | string
            | undefined,
        lastClipContent: () =>
          crystalComps(last(g.nodes)).children?.clipContent as
            | boolean
            | undefined,
      };
    },
  },
];

describe('HONEST capability — node.blendMode: advertised core/map AND the real write lands on every host', () => {
  for (const { host, expectedBlend, build } of PROBES) {
    it(`[${host}] has('node.blendMode')===true + native, and createRectangle({blendMode}) lands the value`, async () => {
      const probe = build();
      // What the descriptor advertises (core → map → available + native):
      expect(probe.backend.capabilities.has(cap('node.blendMode'))).toBe(true);
      expect(probe.backend.capabilities.fidelity(cap('node.blendMode'))).toBe(
        'native',
      );
      // What the REAL adapter now does — the advertised write SUCCEEDS + lands:
      await createUniversal(probe.backend).createRectangle({
        blendMode: 'multiply',
      });
      expect(probe.lastBlendMode()).toBe(expectedBlend);
    });
  }
});

describe('HONEST capability — node.clipContent: advertised core/map AND the real write lands on every host', () => {
  for (const { host, build } of PROBES) {
    it(`[${host}] has('node.clipContent')===true + native, and createFrame({clipContent}) lands the value`, async () => {
      const probe = build();
      expect(probe.backend.capabilities.has(cap('node.clipContent'))).toBe(
        true,
      );
      expect(probe.backend.capabilities.fidelity(cap('node.clipContent'))).toBe(
        'native',
      );
      await createUniversal(probe.backend).createFrame({ clipContent: true });
      expect(probe.lastClipContent()).toBe(true);
    });
  }

  it.each(PROBES.map((p) => p.host))(
    '[%s] a set-scalar clipContent on a NON-container (rect) throws Unavailable (container guard, never silent)',
    async (host) => {
      const { backend } = PROBES.find((p) => p.host === host)!.build();
      const ref = nodeId('r-1');
      const ops: Operation[] = [
        { kind: 'create', ref, nodeKind: 'rect', config: {} },
        { kind: 'set-scalar', ref, prop: 'clipContent', value: true },
      ];
      await expect(backend.commit('clip a rect', ops)).rejects.toThrow(
        Unavailable,
      );
    },
  );
});

/**
 * HONEST capability — node.solidStroke: the row now advertises `map` on all three
 * hosts, so the advertised write must actually SUCCEED and land the stroke. crystal is
 * covered elsewhere; these probes hold figma + penpot honest against their REAL
 * adapters + in-memory fakes (the descriptor flip from `degrade`→`map` would be a lie
 * if the write didn't land).
 */
describe('HONEST capability — node.solidStroke: advertised map AND the real write lands (figma + penpot)', () => {
  it('[figma] has(node.solidStroke) native + createRectangle({strokes}) lands node-level strokes/weight', async () => {
    const f = createFakeFigma();
    const backend = createFigmaBackend(f.figma);
    expect(backend.capabilities.has(cap('node.solidStroke'))).toBe(true);
    expect(backend.capabilities.fidelity(cap('node.solidStroke'))).toBe(
      'native',
    );

    await createUniversal(backend).createRectangle({
      strokes: [stroke({ color: '#123456', width: 3 })],
    });
    const node = last(f.page.children)!;
    expect(node.strokes.length).toBe(1);
    expect(node.strokes[0]!.type).toBe('SOLID');
    expect(node.strokeWeight).toBe(3);
  });

  it('[penpot] has(node.solidStroke) native + createRectangle({strokes}) lands Shape.strokes', async () => {
    const p = createFakePenpot();
    const backend = createPenpotBackend(p.penpot);
    expect(backend.capabilities.has(cap('node.solidStroke'))).toBe(true);
    expect(backend.capabilities.fidelity(cap('node.solidStroke'))).toBe(
      'native',
    );

    await createUniversal(backend).createRectangle({
      strokes: [stroke({ color: '#123456', width: 3 })],
    });
    const shape = last(p.page.children)!;
    expect(shape.strokes.length).toBe(1);
    expect(shape.strokes[0]!.strokeColor).toBe('#123456');
    expect(shape.strokes[0]!.strokeWidth).toBe(3);
  });
});

/**
 * HONEST capability — node.dropShadow (+ the shared `effects` field): the row now
 * advertises core/map on all three hosts AND carries a set-effects op, so the
 * advertised write must actually SUCCEED and land the effect. Each host lands it on
 * its OWN effect surface (figma node.effects[], penpot shadows[], crystal the buffered
 * effects component), proving the ONE neutral `effects` field really fans out per
 * host — never an over-reported map.
 */
describe('HONEST capability — node.dropShadow: advertised map AND the real effect write lands on every host', () => {
  const dropShadow = () =>
    effect({
      type: 'dropShadow',
      visible: true,
      radius: 8,
      color: '#00000040',
      offset: { x: 2, y: 4 },
    });

  it('[figma] has(node.dropShadow) native + createRectangle({effects}) lands node.effects', async () => {
    const f = createFakeFigma();
    const backend = createFigmaBackend(f.figma);
    expect(backend.capabilities.has(cap('node.dropShadow'))).toBe(true);
    expect(backend.capabilities.fidelity(cap('node.dropShadow'))).toBe(
      'native',
    );

    await createUniversal(backend).createRectangle({ effects: [dropShadow()] });
    const node = last(f.page.children)!;
    expect(node.effects.length).toBe(1);
    expect(node.effects[0]!.type).toBe('DROP_SHADOW');
  });

  it('[penpot] has(node.dropShadow) native + createRectangle({effects}) lands Shape.shadows', async () => {
    const p = createFakePenpot();
    const backend = createPenpotBackend(p.penpot);
    expect(backend.capabilities.has(cap('node.dropShadow'))).toBe(true);
    expect(backend.capabilities.fidelity(cap('node.dropShadow'))).toBe(
      'native',
    );

    await createUniversal(backend).createRectangle({ effects: [dropShadow()] });
    const shape = last(p.page.children)!;
    expect(shape.shadows.length).toBe(1);
    expect(shape.shadows[0]!.style).toBe('drop-shadow');
  });

  it('[crystal] has(node.dropShadow) native + createRectangle({effects}) buffers the effects component', async () => {
    const g = createFakeCrystal();
    const backend = createCrystalBackend(g.surface);
    expect(backend.capabilities.has(cap('node.dropShadow'))).toBe(true);
    expect(backend.capabilities.fidelity(cap('node.dropShadow'))).toBe(
      'native',
    );

    await createUniversal(backend).createRectangle({ effects: [dropShadow()] });
    const effects = (last(g.nodes)?.components ?? {}).effects as
      | CrystalEffect[]
      | undefined;
    expect(effects?.length).toBe(1);
    expect(effects?.[0]?.type).toBe('dropShadow');
  });
});

/**
 * ATOMICITY (real penpot adapter, mid-APPLY rollback). figma already covers this
 * (set-component-property on a non-instance rect); penpot had no equivalent. A
 * `set-layout-grids` on a non-board shape is handle-FREE in pre-flight (the
 * converter is total on a valid grid), so its board-only rejection can only fire
 * at APPLY — AFTER the rect materialized on penpot's page. The shared engine's
 * apply-loop rollback must remove the orphan.
 */
describe('penpot real-adapter atomicity — a handle-dependent throw after a create leaves no orphan', () => {
  it('set-layout-grids on a non-board rect throws at apply; rollback removes the just-created rect', async () => {
    const { penpot, page } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const ref = nodeId('r-1');
    const grid: LayoutGrid = {
      pattern: 'columns',
      visible: true,
      color: '#000000',
      count: 3,
      size: 40,
      gutter: 8,
      margin: 16,
      alignment: 'stretch',
    };
    const ops: Operation[] = [
      { kind: 'create', ref, nodeKind: 'rect', config: {} },
      { kind: 'set-layout-grids', ref, value: [grid] },
    ];
    await expect(backend.commit('grids on a rect', ops)).rejects.toThrow(
      Unavailable,
    );
    // If rollback were absent, the rect would remain — a partial-commit orphan.
    expect(page.children.length).toBe(0);
  });
});

/**
 * NEVER-SILENT (penpot, real adapter). The `node.gradientFill` descriptor note
 * asserts penpot "DROPS shear ... never silent". A sheared gradient now surfaces a
 * `DegradeWarning` through the RUNTIME `onDegrade` channel: `convertPaintToPenpot`
 * detects the loss math-agnostically (a faithful transform round-trips; a sheared
 * one diverges) and routes it into a `gradientShear` degrade, the penpot `setFills`
 * returns it, the engine enriches it with `{ host, ref }` and returns it from
 * `commit`, and `createUniversal`'s `onDegrade` sink fans it out. The gradient still
 * RENDERS axis-aligned (the loss is non-fatal); a faithful (shear-free) transform
 * fires NO warning (no false positive).
 */
describe('penpot gradient shear loss surfaces a DegradeWarning through onDegrade (never silent)', () => {
  it('a sheared linear-gradient fill fires onDegrade with a gradientShear warning; still renders', async () => {
    const { penpot, page } = createFakePenpot();
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createPenpotBackend(penpot), {
      onDegrade: (w) => warnings.push(w),
    });

    const sheared = linearGradient({
      angle: 0,
      stops: [
        { color: '#ff0000', position: 0 },
        { color: '#0000ff', position: 1 },
      ],
      transform: [1, 0.5, 0, 0, 1, 0], // Row0 shear (m01 = 0.5) penpot cannot hold.
    });

    const ref = await universal.createRectangle({ fills: [sheared] });

    // The loss is REPORTED through the runtime channel...
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      field: 'gradientShear',
      host: 'penpot',
      ref,
    });
    // ...but non-fatal: the fill still renders (axis-aligned).
    expect(page.children[0]!.fills[0]!.fillColorGradient!.type).toBe('linear');
  });

  it('a faithful (shear-free) gradient fires NO onDegrade — no false positive', async () => {
    const { penpot } = createFakePenpot();
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createPenpotBackend(penpot), {
      onDegrade: (w) => warnings.push(w),
    });

    // An angle-only linear gradient carries no transform → no shear → no loss.
    await universal.createRectangle({
      fills: [
        linearGradient({
          angle: 90,
          stops: [
            { color: '#ff0000', position: 0 },
            { color: '#0000ff', position: 1 },
          ],
        }),
      ],
    });

    expect(warnings).toEqual([]);
  });
});

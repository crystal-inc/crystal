import { describe, it, expect } from 'vitest';
import { createFigmaBackend } from '../../src/backends/figma';
import { createPenpotBackend } from '../../src/backends/penpot';
import { createGlazeBackend } from '../../src/backends/glaze';
import { createUniversal } from '../../src/frontends/universal/universal';
import { cap } from '../../src/capabilities';
import { Unavailable } from '../../src/errors';
import { nodeId, type Operation } from '../../src/ir/operation';
import type { LayoutGrid } from '../../src/layoutGrid';
import { linearGradient } from '../../src/paint';
import type { HostBackend } from '../../src/backends/HostBackend';
import { createFakeFigma } from './figma/_fakeFigma';
import { createFakePenpot } from './penpot/_fakePenpot';
import { createFakeGlaze } from './glaze/_fakeGlaze';

/**
 * FIRST-PRINCIPLES descriptor-honesty audit against the REAL adapters (real
 * adapter + shared engine over each host's in-memory fake) — NOT the permissive
 * `__tests__/_fakeBackend.ts`, whose `set-scalar` handler is `nd[op.prop] = value`
 * (sets ANY scalar, never validates). That leniency is exactly what masked the
 * `text.characters` write bug a reviewer caught.
 *
 * These probes exercise the SAME class of masking for TWO rows that were NOT
 * given the `text.characters` fix (`op:null`, `configField:null`):
 *
 *   `node.blendMode`  — descriptor: tier `core`, configField `blendMode`,
 *                       op `set-scalar`, hosts all `map`.
 *   `node.clipContent`— descriptor: tier `core`, configField `clipContent`,
 *                       op `set-scalar`, hosts all `map`.
 *
 * Being `core`, the totality guard FORCES `map` on every host, so
 * `capabilities.has(...)` returns `true` and `fidelity(...)` returns `'native'`
 * on figma / glaze / penpot. But NO adapter has `blendMode` / `clipContent` in
 * its scalar allowlist (`figma` SCALAR_SETTERS / `penpot` SCALAR_SETTERS / `glaze`
 * SCALAR_ROUTING all omit them and their own comments say "no faithful converter
 * yet"), so the advertised write throws `Unavailable` on ALL THREE. `has()` lies.
 *
 * These tests PASS: they characterize the real never-silent throw (honest) while
 * asserting the `has()===true` the descriptor advertises next to it — making the
 * DESCRIPTOR LIE visible in the suite. The fix is the `text.characters` treatment
 * (`op:null` + `configField:null`, move out of `core`), reported to the author.
 */
describe('DESCRIPTOR LIE — node.blendMode advertised core/map but the real write throws on every host', () => {
  const hosts: readonly { host: string; build: () => HostBackend }[] = [
    { host: 'figma', build: () => createFigmaBackend(createFakeFigma().figma) },
    { host: 'penpot', build: () => createPenpotBackend(createFakePenpot().penpot) },
    { host: 'glaze', build: () => createGlazeBackend(createFakeGlaze().surface) },
  ];

  for (const { host, build } of hosts) {
    it(`[${host}] has('node.blendMode')===true + fidelity native, yet createRectangle({blendMode}) throws Unavailable`, async () => {
      const backend = build();
      // What the descriptor advertises (core → map → available + native):
      expect(backend.capabilities.has(cap('node.blendMode'))).toBe(true);
      expect(backend.capabilities.fidelity(cap('node.blendMode'))).toBe('native');
      // What the REAL adapter does — the advertised write path is unhonourable:
      await expect(
        createUniversal(backend).createRectangle({ blendMode: 'multiply' }),
      ).rejects.toThrow(Unavailable);
    });
  }
});

describe('DESCRIPTOR LIE — node.clipContent advertised core/map but the real write throws on every host', () => {
  const hosts: readonly { host: string; build: () => HostBackend }[] = [
    { host: 'figma', build: () => createFigmaBackend(createFakeFigma().figma) },
    { host: 'penpot', build: () => createPenpotBackend(createFakePenpot().penpot) },
    { host: 'glaze', build: () => createGlazeBackend(createFakeGlaze().surface) },
  ];

  for (const { host, build } of hosts) {
    it(`[${host}] has('node.clipContent')===true + fidelity native, yet createFrame({clipContent}) throws Unavailable`, async () => {
      const backend = build();
      expect(backend.capabilities.has(cap('node.clipContent'))).toBe(true);
      expect(backend.capabilities.fidelity(cap('node.clipContent'))).toBe('native');
      await expect(
        createUniversal(backend).createFrame({ clipContent: true }),
      ).rejects.toThrow(Unavailable);
    });
  }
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
    await expect(backend.commit('grids on a rect', ops)).rejects.toThrow(Unavailable);
    // If rollback were absent, the rect would remain — a partial-commit orphan.
    expect(page.children.length).toBe(0);
  });
});

/**
 * NEVER-SILENT gap (penpot, real adapter). The `node.gradientFill` descriptor note
 * asserts penpot "DROPS shear ... never silent" — but `gradientTransformToPenpotPoints`
 * (wired via `convertPaintToPenpot` → `setFills`) drops the shear with NO report
 * mechanism (no `exact:false`, no warning, no throw), UNLIKE the image-scaleMode /
 * strokeDash degrades which return `exact:false`. A user-supplied sheared
 * `linearGradient({ transform })` therefore silently loses its shear on penpot.
 * This test documents the CURRENT behavior (silently reshaped, no throw) so the
 * gap is visible; the "never silent" claim is unfulfilled here — reported.
 */
describe('penpot gradient shear is silently dropped (never-silent claim unfulfilled)', () => {
  it('a sheared linear-gradient transform reshapes to the axis with no throw / no reported loss', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    // Row0 carries a shear (m01 = 0.5) that penpot's axis+implied-perpendicular
    // model cannot represent. The write does NOT throw and surfaces no loss report.
    const sheared = linearGradient({
      angle: 0,
      stops: [
        { color: '#ff0000', position: 0 },
        { color: '#0000ff', position: 1 },
      ],
      transform: [1, 0.5, 0, 0, 1, 0],
    });

    await universal.createRectangle({ fills: [sheared] });

    const node = page.children[0]!;
    const grad = node.fills[0]!.fillColorGradient!;
    // Silently accepted as a plain linear gradient — the shear is gone, unreported.
    expect(grad.type).toBe('linear');
  });
});

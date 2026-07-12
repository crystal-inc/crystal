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
import {
  gradientTransformToPenpotPoints,
  penpotPointsToGradientTransform,
} from '../../src/convert/penpot/gradient';
import type { HostBackend } from '../../src/backends/HostBackend';
import { createFakeFigma } from './figma/_fakeFigma';
import { createFakePenpot } from './penpot/_fakePenpot';
import { createFakeGlaze, type RecordedNode } from './glaze/_fakeGlaze';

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
 * `ShapeBase.blendMode` / glaze `AppearanceComponent.blendMode`) and a settable
 * frame/board clip toggle (`BaseFrameMixin.clipsContent` / penpot `Board.clipContent`
 * / glaze `ChildrenComponent.clipContent`). These probes hold the descriptor
 * HONEST: the advertised write must actually SUCCEED on all three hosts and land
 * the value — and the container-only `clipContent` write must throw a typed
 * `Unavailable` on a NON-container (never a silent no-op).
 */
const last = <T>(arr: readonly T[]): T | undefined => arr[arr.length - 1];

/** A recorded glaze node's buffered component bag, typed for readback (fake stores `Record<string, unknown>`). */
const glazeComps = (
  node: RecordedNode | undefined,
): { appearance?: Record<string, unknown>; children?: Record<string, unknown> } =>
  (node?.components ?? {}) as { appearance?: Record<string, unknown>; children?: Record<string, unknown> };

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
    host: 'glaze',
    expectedBlend: 'multiply',
    build: () => {
      const g = createFakeGlaze();
      return {
        backend: createGlazeBackend(g.surface),
        lastBlendMode: () => glazeComps(last(g.nodes)).appearance?.blendMode as string | undefined,
        lastClipContent: () => glazeComps(last(g.nodes)).children?.clipContent as boolean | undefined,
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
      expect(probe.backend.capabilities.fidelity(cap('node.blendMode'))).toBe('native');
      // What the REAL adapter now does — the advertised write SUCCEEDS + lands:
      await createUniversal(probe.backend).createRectangle({ blendMode: 'multiply' });
      expect(probe.lastBlendMode()).toBe(expectedBlend);
    });
  }
});

describe('HONEST capability — node.clipContent: advertised core/map AND the real write lands on every host', () => {
  for (const { host, build } of PROBES) {
    it(`[${host}] has('node.clipContent')===true + native, and createFrame({clipContent}) lands the value`, async () => {
      const probe = build();
      expect(probe.backend.capabilities.has(cap('node.clipContent'))).toBe(true);
      expect(probe.backend.capabilities.fidelity(cap('node.clipContent'))).toBe('native');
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
      await expect(backend.commit('clip a rect', ops)).rejects.toThrow(Unavailable);
    },
  );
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
 * NEVER-SILENT (penpot, real adapter). The `node.gradientFill` descriptor note
 * asserts penpot "DROPS shear ... never silent". `gradientTransformToPenpotPoints`
 * now DETECTS the loss math-agnostically (a faithful conversion round-trips:
 * `penpotPointsToGradientTransform(points) ≈ t`; divergence = dropped structure)
 * and REPORTS it via the same `exact:false` mechanism the image-scaleMode /
 * strokeDash degrades use — the converter-boundary report. A sheared gradient
 * still RENDERS axis-aligned (the loss is reported, not fatal); a faithful
 * (shear-free) transform reports NO loss (no false positive).
 *
 * REMAINING (flagged): the `exact` flag is available at the converter boundary but
 * not yet surfaced through the apply path (`convertPaintToPenpot` → `setFills`
 * returns void) — identical to the strokeDash / image `exact:false` degrades, none
 * of which are wired into a runtime warning channel yet (no such channel exists;
 * `cli/report.ts` is the STATIC descriptor report). Surfacing all three through a
 * commit-time degrade-warning channel is one cross-cutting write-surface change.
 */
describe('penpot gradient shear loss is REPORTED, never silent', () => {
  it('a sheared linear-gradient transform reports exact:false at the converter boundary', () => {
    // Row0 carries a shear (m01 = 0.5) penpot's axis+implied-perpendicular model
    // cannot hold. The converter detects the loss via round-trip and reports it.
    expect(gradientTransformToPenpotPoints([1, 0.5, 0, 0, 1, 0]).exact).toBe(false);
  });

  it('the sheared gradient still RENDERS (axis-aligned) — the loss is non-fatal', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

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
    // Rendered axis-aligned (shear dropped) — the fill is not lost, just degraded.
    expect(grad.type).toBe('linear');
  });

  it('a faithful (shear-free) transform reports NO loss — no false positive', () => {
    // A canonical axis-aligned transform round-trips exactly → exact:true.
    const faithful = penpotPointsToGradientTransform({ startX: 0, startY: 0.5, endX: 1, endY: 0.5 });
    expect(gradientTransformToPenpotPoints(faithful).exact).toBe(true);
  });
});

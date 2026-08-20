import { describe, it, expect } from 'vitest';
import type { Gradient } from '@penpot/plugin-types';
import { runPenpotPlugin, type PenpotLike } from '../../../../src/frontends/facade/penpot/penpotFacade';
import { createPenpotBackend } from '../../../../src/backends/penpot';
import { createCrystalBackend } from '../../../../src/backends/crystal';
import { createFigmaBackend } from '../../../../src/backends/figma';
import { Unavailable } from '../../../../src/errors';
import { createFakePenpot } from '../../../backends/penpot/_fakePenpot';
import { createFakeCrystal } from '../../../backends/crystal/_fakeCrystal';
import { createFakeFigma } from '../../../backends/figma/_fakeFigma';

/**
 * The composition proof for `@crystal/universal-plugin`: ONE Penpot-style plugin, written once
 * against the `penpot.*` API, runs UNCHANGED on the figma, crystal, AND penpot
 * backends. The forward-path headline — "a penpot plugin → everywhere".
 *
 * The SAME `penpotPlugin` function below is defined exactly once and fed to three
 * `runPenpotPlugin(<backend>, penpotPlugin)` calls. It never knows which host it
 * runs on; the shared inbound harness re-shapes its `penpot.*` calls into the
 * neutral op stream, and each real backend adapter lands that stream on its host.
 */

/** A plugin written for Penpot — uses only `penpot.*`. It never knows its host. */
const penpotPlugin = (penpot: PenpotLike): void => {
  const r = penpot.createRectangle();
  r.x = 20;
  r.resize(300, 150);
  r.fills = [{ fillColor: '#0000ff', fillOpacity: 1 }];
};

/** A box-normalized penpot RADIAL gradient (valid [0,1] endpoints), red→blue. */
const radialGradient: Gradient = {
  type: 'radial',
  startX: 0.5,
  startY: 0.5,
  endX: 1,
  endY: 0.5,
  width: 1,
  stops: [
    { color: '#ff0000', opacity: 1, offset: 0 },
    { color: '#0000ff', opacity: 1, offset: 1 },
  ],
};

/** The same forward-path plugin, but painting a penpot RADIAL gradient. */
const penpotPlugin2 = (penpot: PenpotLike): void => {
  const r = penpot.createRectangle();
  r.fills = [{ fillColorGradient: radialGradient }];
};

/** Loose view over crystal's buffered component bag (fake stores it as `Record<string, unknown>`). */
interface CrystalComps {
  transform?: Record<string, number>;
  fills?: { paint: { type: string; color?: unknown } }[];
}

describe('composition — one penpot plugin runs unchanged on figma + crystal + penpot', () => {
  it('a Penpot plugin, unchanged, produced a shape on Figma', async () => {
    const { figma, page } = createFakeFigma();

    await runPenpotPlugin(createFigmaBackend(figma), penpotPlugin);

    // A Penpot plugin, unchanged, produced a shape on Figma.
    expect(page.children.length).toBe(1);
    const node = page.children[0]!;
    expect(node.x).toBe(20);
    expect(node.width).toBe(300); // applied via r.resize(300, 150)

    // penpot { fillColor: '#0000ff' } → neutral solid → figma SOLID color ≈ blue.
    const fill = node.fills[0]!;
    expect(fill.type).toBe('SOLID');
    if (fill.type !== 'SOLID') throw new Error('expected SOLID');
    expect(fill.color.r).toBeCloseTo(0);
    expect(fill.color.g).toBeCloseTo(0);
    expect(fill.color.b).toBeCloseTo(1);
  });

  it('a Penpot plugin, unchanged, produced a node on crystal', async () => {
    const fake = createFakeCrystal();

    await runPenpotPlugin(createCrystalBackend(fake.surface), penpotPlugin);

    // ONE insertNode carrying the full neutral component bag.
    expect(fake.nodes.length).toBe(1);
    const node = fake.nodes[0]!;
    expect(node.type).toBe('rect');

    const comps = node.components as CrystalComps;
    expect(comps.transform!.x).toBe(20);
    expect(comps.transform!.width).toBe(300);
    // penpot { fillColor: '#0000ff' } → neutral solid → crystal paint (RGBA, 0..1 channels).
    expect(comps.fills![0]!.paint).toEqual({ type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } });
  });

  it('a Penpot plugin, unchanged, produced a shape on penpot (fill round-trips penpot→neutral→penpot)', async () => {
    const { penpot, page } = createFakePenpot();

    await runPenpotPlugin(createPenpotBackend(penpot), penpotPlugin);

    // The blue solid went penpot fill → neutral (inbound) → penpot fill (outbound)
    // and came back the same '#0000ff' — a lossless round-trip.
    expect(page.children.length).toBe(1);
    const fill = page.children[0]!.fills[0]!;
    expect(fill.fillColor).toBe('#0000ff');
    expect(fill.fillOpacity).toBe(1);
  });

  it('a freshly created penpot rectangle proxy reports type "rectangle" (penpot Shape.type string)', async () => {
    const { penpot } = createFakePenpot();

    // The plugin's return value flows straight back out of runPenpotPlugin, so we
    // read the created proxy's `.type` inside the run and assert it here. Penpot's
    // REAL Shape.type for a rectangle is 'rectangle', not 'rect'.
    const type = await runPenpotPlugin(createPenpotBackend(penpot), (p) => p.createRectangle().type);
    expect(type).toBe('rectangle');
  });

  it('a penpot RADIAL gradient lands on crystal but honestly degrades (Unavailable) on figma', async () => {
    // crystal supports radial natively → the penpot radial survives to a crystal radial paint.
    const fake = createFakeCrystal();
    await runPenpotPlugin(createCrystalBackend(fake.surface), penpotPlugin2);

    const comps = fake.nodes[0]!.components as CrystalComps;
    expect(comps.fills![0]!.paint.type).toBe('radial-gradient');

    // figma has no faithful radial-gradient → gradientTransform mapping yet, so the
    // SAME plugin surfaces the honest per-host capability difference as a typed
    // `Unavailable` at the façade boundary — a real conversion where the host can,
    // an explicit degrade where it can't, never a silently-wrong render.
    const { figma } = createFakeFigma();
    await expect(runPenpotPlugin(createFigmaBackend(figma), penpotPlugin2)).rejects.toThrow(Unavailable);
  });
});

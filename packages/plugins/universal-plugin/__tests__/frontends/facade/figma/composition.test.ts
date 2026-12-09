/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import {
  runFigmaPlugin,
  type FigmaLike,
} from '../../../../src/frontends/facade/figma/figmaFacade';
import { createPenpotBackend } from '../../../../src/backends/penpot';
import { createCrystalBackend } from '../../../../src/backends/crystal';
import { createFigmaBackend } from '../../../../src/backends/figma';
import { angleToGradientTransform } from '../../../../src/convert/figma/gradientTransform';
import { createFakePenpot } from '../../../backends/penpot/_fakePenpot';
import { createFakeCrystal } from '../../../backends/crystal/_fakeCrystal';
import { createFakeFigma } from '../../../backends/figma/_fakeFigma';

/**
 * The composition proof for `@crystal/universal-plugin`: ONE Figma-style plugin, written once
 * against the `figma.*` API, runs UNCHANGED on the penpot, crystal, AND figma
 * backends. This is the reverse-path headline — "any plugin → everywhere".
 *
 * The SAME `figmaPlugin` function below is defined exactly once and fed to three
 * `runFigmaPlugin(<backend>, figmaPlugin)` calls. It never knows which host it
 * runs on; the shared inbound harness re-shapes its `figma.*` calls into the
 * neutral op stream, and each real backend adapter lands that stream on its host.
 */

/** A plugin written for Figma — uses only `figma.*`. It never knows its host. */
const figmaPlugin = (figma: FigmaLike): void => {
  const r = figma.createRectangle();
  r.x = 20;
  r.resize(300, 150);
  r.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 } }];
};

/** The same reverse-path plugin, but painting a Figma LINEAR gradient. */
const figmaPlugin2 = (figma: FigmaLike): void => {
  const r = figma.createRectangle();
  r.fills = [
    {
      type: 'GRADIENT_LINEAR',
      gradientTransform: angleToGradientTransform(90),
      gradientStops: [
        { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    },
  ];
};

/** Loose view over crystal's buffered component bag (fake stores it as `Record<string, unknown>`). */
interface CrystalComps {
  transform?: Record<string, number>;
  fills?: { paint: unknown }[];
}

describe('composition — one figma plugin runs unchanged on penpot + crystal + figma', () => {
  it('a Figma plugin, unchanged, produced a shape on Penpot', async () => {
    const { penpot, page } = createFakePenpot();

    await runFigmaPlugin(createPenpotBackend(penpot), figmaPlugin);

    // A Figma plugin, unchanged, produced a shape on Penpot.
    expect(page.children.length).toBe(1);
    const node = page.children[0]!;
    expect(node.x).toBe(20);
    expect(node.width).toBe(300); // applied via node.resize(300, 150)
    // figma SOLID {r:0,g:0,b:1} → neutral solid('#0000ff') → penpot { fillColor, fillOpacity }
    expect(node.fills[0]!.fillColor).toBe('#0000ff');
    expect(node.fills[0]!.fillOpacity).toBe(1);
  });

  it('a Figma plugin, unchanged, produced a node on crystal', async () => {
    const fake = createFakeCrystal();

    await runFigmaPlugin(createCrystalBackend(fake.surface), figmaPlugin);

    // ONE insertNode carrying the full neutral component bag.
    expect(fake.nodes.length).toBe(1);
    const node = fake.nodes[0]!;
    expect(node.type).toBe('rect');

    const comps = node.components as CrystalComps;
    expect(comps.transform!.x).toBe(20);
    expect(comps.transform!.width).toBe(300);
    // figma SOLID {r:0,g:0,b:1} → neutral solid → crystal paint (RGBA, 0..1 channels)
    expect(comps.fills![0]!.paint).toEqual({
      type: 'solid',
      color: { r: 0, g: 0, b: 1, a: 1 },
    });
  });

  it('a Figma plugin, unchanged, produced a node on figma (paint round-trips figma→neutral→figma)', async () => {
    const { figma, page } = createFakeFigma();

    await runFigmaPlugin(createFigmaBackend(figma), figmaPlugin);

    expect(page.children.length).toBe(1);
    const node = page.children[0]!;
    expect(node.x).toBe(20);
    expect(node.width).toBe(300); // applied via node.resize(300, 150)

    // The blue SOLID went figma paint → neutral (inbound) → figma paint (outbound)
    // and came back a SOLID whose color is still blue — a lossless round-trip.
    const fill = node.fills[0]!;
    expect(fill.type).toBe('SOLID');
    if (fill.type !== 'SOLID') throw new Error('expected SOLID');
    expect(fill.color.r).toBeCloseTo(0);
    expect(fill.color.g).toBeCloseTo(0);
    expect(fill.color.b).toBeCloseTo(1);
  });

  it('a Figma LINEAR gradient becomes a Penpot linear gradient (cross-tool)', async () => {
    const { penpot, page } = createFakePenpot();

    await runFigmaPlugin(createPenpotBackend(penpot), figmaPlugin2);

    // A figma GRADIENT_LINEAR, unchanged, became a penpot linear gradient.
    expect(page.children.length).toBe(1);
    const grad = page.children[0]!.fills[0]!.fillColorGradient!;
    expect(grad.type).toBe('linear');
  });
});

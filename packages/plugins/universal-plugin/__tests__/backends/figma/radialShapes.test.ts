/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import { createFigmaBackend } from '../../../src/backends/figma';
import { createFakeFigma } from '../../../src/testing/fakeFigma';

/**
 * Hydrating an existing Figma parametric radial shape (POLYGON / STAR) maps its
 * KIND into the neutral read model instead of throwing — never-silent. The
 * neutral `NodeSnapshot` does not carry the parametric params yet (the create
 * surface's `NodeKind` is narrow), so this is a kind-only read mapping.
 */
describe('createFigmaBackend — radial shape hydration', () => {
  it('hydrates a POLYGON to the neutral "polygon" kind (was an Unavailable throw)', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const poly = makeNode('POLYGON');
    page.selection = [poly];

    const backend = createFigmaBackend(figma);
    const sel = await backend.selection();
    const map = await backend.hydrate(sel);

    expect(map.get(sel[0]!)?.kind).toBe('polygon');
  });

  it('hydrates a STAR to the neutral "star" kind (was an Unavailable throw)', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const star = makeNode('STAR');
    page.selection = [star];

    const backend = createFigmaBackend(figma);
    const sel = await backend.selection();
    const map = await backend.hydrate(sel);

    expect(map.get(sel[0]!)?.kind).toBe('star');
  });
});

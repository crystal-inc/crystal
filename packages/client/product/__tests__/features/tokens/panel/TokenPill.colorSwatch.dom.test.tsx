/**
 * The colour pill in the Tokens panel shows the colour its Token RESOLVES to.
 *
 * The swatch used to be built by reading `value.source` as CSS, which is `null`
 * for every reference — so `color.brand = {primitives.color.base}` drew as a
 * plain type icon, exactly as if the designer had never given it a colour. A
 * reference is how a designer says "the brand colour", and the answer to that
 * is a colour.
 *
 * Trophy-style: the real panel over a real `WorkspaceDoc`, seeded the way the
 * `tokens-library` E2E scenario seeds it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { cssToRgba, rgbaToHex8 } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderTokensPanel } from '../_tokensPanelHarness';
import { setTestToken } from '../../../_tokenTestUtils';

const BASE_HEX = '#ff6d00ff';

/**
 * The `tokens-library` shape in miniature: a base colour in a reference-only
 * Set, a Token referencing it, and the same reference lightened.
 */
function seedReferencedColors(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({ id: 'primitives', name: 'primitives', tokens: {} });
  doc.tokenStore.setTokenSetStatus('primitives', 'reference-only');

  setTestToken(doc.tokenStore, 'primitives', 'primitives.color.base', {
    name: 'primitives.color.base',
    type: 'color',
    value: { type: 'color', source: BASE_HEX },
  });
  setTestToken(doc.tokenStore, 'core', 'color.literal', {
    name: 'color.literal',
    type: 'color',
    value: { type: 'color', source: BASE_HEX },
  });
  setTestToken(doc.tokenStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '{primitives.color.base}' },
  });
  setTestToken(doc.tokenStore, 'core', 'color.tint', {
    name: 'color.tint',
    type: 'color',
    value: {
      type: 'color',
      source: '{primitives.color.base}',
      modifier: { type: 'lighten', value: '0.35', space: 'srgb' },
    },
  });
  setTestToken(doc.tokenStore, 'core', 'color.broken', {
    name: 'color.broken',
    type: 'color',
    value: { type: 'color', source: '{palette.missing}' },
  });
}

/** The pill a designer clicks, found by the leaf name its label starts with. */
function chip(leafName: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${leafName}`) });
}

/**
 * The eight-digit hex a chip is painting, or `null` when it paints nothing.
 *
 * The swatch is `aria-hidden` and rightly so — it carries no name of its own,
 * the chip's does — so the assertion reaches for it through the chip rather
 * than through a query, which is what keeps a test attribute out of the
 * product.
 */
function swatchHex(element: HTMLElement): string | null {
  const swatch = element.querySelector<HTMLElement>('span[aria-hidden="true"]');
  if (!swatch) return null;
  const rgba = cssToRgba(swatch.style.backgroundColor);
  return rgba ? rgbaToHex8(rgba) : null;
}

describe('Tokens panel — colour pills show the resolved colour', () => {
  afterEach(() => cleanup());

  it('a colour Token that is a reference paints the colour it points at', async () => {
    await renderTokensPanel({ setup: seedReferencedColors });

    expect(swatchHex(chip('brand'))).toBe(BASE_HEX);
  });

  it('a literal colour still paints itself', async () => {
    await renderTokensPanel({ setup: seedReferencedColors });

    expect(swatchHex(chip('literal'))).toBe(BASE_HEX);
  });

  it("a modifier is accounted for — the chip is the Token's colour, not its base", async () => {
    await renderTokensPanel({ setup: seedReferencedColors });

    const tint = swatchHex(chip('tint'));

    expect(tint).not.toBeNull();
    expect(tint).not.toBe(BASE_HEX);
  });

  it('an unresolvable reference paints no colour, keeps a hollow dot, and says why', async () => {
    const { user } = await renderTokensPanel({ setup: seedReferencedColors });

    const broken = chip('broken');

    // A hollow dot rather than a black one: black would be an answer, and
    // there is none — but the dot's place stays, so it still reads as a colour.
    const dot = broken.querySelector<HTMLElement>('span[aria-hidden="true"]');
    // The first decorative mark is the dot itself, not the trailing "?".
    expect(dot?.textContent).toBe('');
    expect(dot!.style.backgroundColor).toBe('');
    expect(swatchHex(broken)).toBeNull();
    await user.hover(broken);
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toContain('Resolved: unresolved — missing “palette.missing”');
  });

  it('a resolved chip reports the colour it resolved to in its tooltip', async () => {
    const { user } = await renderTokensPanel({ setup: seedReferencedColors });

    await user.hover(chip('brand'));
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toContain('Resolved: #ff6d00');
  });
});

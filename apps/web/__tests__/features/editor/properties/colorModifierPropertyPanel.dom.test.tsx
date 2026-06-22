/**
 * Integration test — structured color modifiers in the property-panel color
 * picker. Binds a fill color to a `{brand}` variable, opens the variable
 * picker popover off the binding pill, and drives the modifier controls:
 *
 *  - add a `darken` modifier → the fill's value-source entry carries
 *    `modifier: { type: 'darken', ... }` AND the resolved fill paint is darker
 *    than the base `{brand}` color.
 *  - remove the modifier → entry's `modifier` is gone, paint back to base.
 *  - switch to `mix` with a mix color → resolves correctly (entry carries the
 *    mix modifier, paint moved toward the mix color).
 *
 * Asserts against `doc.scene` (the resolved paint on the fill + the
 * `valueSources` entry), never callback spies.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup, within } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import type { SolidPaint } from '@repo/paint';
import type { ColorModifier } from '@repo/engine/variables';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { applyVariable } from '@/features/editor/core/operations/values/apply';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../_test-utils';

const SET_ID = 'colors';
const VAR_PATH = 'brand';
// A mid blue so darken/mix produce a clearly different RGBA.
const BRAND_HEX = '#3366ccff';

interface Seeded {
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'];
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'];
  nodeId: string;
}

/** Render FillInputs for a single rect whose fill is bound to {brand}. */
async function setupBoundFill(): Promise<Seeded> {
  const rendered = await renderWithDoc(<div />, {
    setup: (doc) => {
      doc.variableStore.addSet({
        id: SET_ID,
        name: 'Colors',
        variables: {
          [VAR_PATH]: {
            name: VAR_PATH,
            type: 'color',
            value: { type: 'color', source: BRAND_HEX },
          },
        },
      });
    },
  });
  const { doc, user } = rendered;

  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
  page.sceneGraph.addNode(rect);

  // Bind fill[0]'s paint to {brand} — mirror useVariablePicker.bind.
  const fill = page.sceneGraph.getNode(rect.id)?.components.fills?.fills[0];
  const fillKey = fill?.referenceId ?? 'fill-0';
  await doc.atomic('Bind variable', () => {
    applyVariable(rect.id, { name: VAR_PATH, type: 'color' }, { variableStore: doc.variableStore }, {
      target: { kind: 'fill', fillKey, field: 'paint' },
    });
  });

  rendered.rerender(<FillInputs ids={[rect.id]} />);

  return { doc, user, nodeId: rect.id };
}

function readFillEntry(s: Seeded) {
  const page = s.doc.getPages()[0]!;
  const node = page.sceneGraph.getNode(s.nodeId);
  const sources = node?.components.valueSources?.sources ?? {};
  const key = Object.keys(sources).find((k) => k.startsWith('fill:') && k.endsWith(':paint'));
  return key ? sources[key] : undefined;
}

function readFillPaint(s: Seeded): SolidPaint {
  const page = s.doc.getPages()[0]!;
  const paint = page.sceneGraph.getNode(s.nodeId)?.components.fills?.fills[0]?.paint;
  if (!paint || paint.type !== 'solid') throw new Error('expected solid fill paint');
  return paint;
}

function luma(p: SolidPaint): number {
  return p.color.r + p.color.g + p.color.b;
}

/** Open the variable picker popover off the binding pill. */
async function openPicker(user: Seeded['user']) {
  const pill = screen.getByText(`{${VAR_PATH}}`);
  await user.click(pill);
}

describe('property-panel color picker — structured color modifier', () => {
  afterEach(() => cleanup());

  it('adding a darken modifier persists it on the fill entry AND darkens the resolved paint', async () => {
    const s = await setupBoundFill();
    const baseLuma = luma(readFillPaint(s));

    await openPicker(s.user);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));

    // Default modifier is lighten/0.2 — switch to darken, set a clear amount.
    const operation = screen.getByLabelText('Operation') as HTMLSelectElement;
    await s.user.selectOptions(operation, 'darken');

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.source).toBe(`{${VAR_PATH}}`);
    expect(entry?.modifier).toEqual<ColorModifier>({ type: 'darken', value: '0.3', space: 'srgb' });

    // Resolved paint must be darker than the base {brand} color.
    expect(luma(readFillPaint(s))).toBeLessThan(baseLuma);
  });

  it('removing the modifier drops it from the entry and restores the base resolved paint', async () => {
    const s = await setupBoundFill();
    const baseLuma = luma(readFillPaint(s));

    await openPicker(s.user);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));

    const operation = screen.getByLabelText('Operation') as HTMLSelectElement;
    await s.user.selectOptions(operation, 'darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    expect(readFillEntry(s)?.modifier).toBeDefined();
    expect(luma(readFillPaint(s))).toBeLessThan(baseLuma);

    // Remove — modifier gone, paint back to base luma.
    await s.user.click(screen.getByRole('button', { name: 'Remove' }));

    expect(readFillEntry(s)?.modifier).toBeUndefined();
    expect(readFillEntry(s)?.source).toBe(`{${VAR_PATH}}`);
    expect(luma(readFillPaint(s))).toBeCloseTo(baseLuma, 5);
  });

  it('switching the operation to mix with a mix color resolves correctly', async () => {
    const s = await setupBoundFill();
    const base = readFillPaint(s);

    await openPicker(s.user);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));

    const operation = screen.getByLabelText('Operation') as HTMLSelectElement;
    await s.user.selectOptions(operation, 'mix');

    // Mix 0.5 with the default white (#ffffffff) pushes the blue toward white,
    // i.e. brighter than the base.
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.5');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.modifier?.type).toBe('mix');
    expect(entry?.modifier).toMatchObject({ type: 'mix', value: '0.5', color: '#ffffffff' });

    // Mixing toward white raises luma.
    expect(luma(readFillPaint(s))).toBeGreaterThan(luma(base));
  });

  it('the mix-color "With" picker opens above the variable-picker overlay and accepts input', async () => {
    const s = await setupBoundFill();

    await openPicker(s.user);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await s.user.selectOptions(screen.getByLabelText('Operation') as HTMLSelectElement, 'mix');

    // Open the mix-color "With" swatch. The swatch is the only button inside the
    // "With" row (no accessible name), so scope to that row.
    const withRow = screen.getByText('With').closest('label') as HTMLLabelElement;
    const withSwatch = within(withRow).getByRole('button');
    await s.user.click(withSwatch);

    // The mix-color ColorPickerPopover must render. Its hex field is reachable
    // (proving it isn't occluded / closed by the z-999 outside-click overlay).
    // Default mode is hex; there's exactly one hex field in the popover.
    const hexInput = await screen.findByDisplayValue(/^#?ffffff$/i);

    // Regression guard for the z-index fix: the popover container sits ABOVE the
    // variable-picker's z-999 outside-click overlay. clsx passes `z-[1001]`
    // through verbatim onto the popover's positioned container.
    const popoverContainer = hexInput.closest('div.fixed') as HTMLDivElement;
    expect(popoverContainer.className).toContain('z-[1001]');
    expect(popoverContainer.className).not.toContain('z-50');

    // Typing a new hex commits the mix color onto the modifier — the picker is
    // alive and receiving input, not unmounted by the overlay's onClose.
    await s.user.clear(hexInput);
    await s.user.type(hexInput, '#000000');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.modifier?.type).toBe('mix');
    // rgbaToHex8 of opaque black.
    expect((entry?.modifier as { color?: string }).color).toBe('#000000ff');
  });
});

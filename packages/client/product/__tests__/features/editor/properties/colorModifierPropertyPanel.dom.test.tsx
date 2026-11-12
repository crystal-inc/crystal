import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
/**
 * Integration test — structured color modifiers in the property-panel COLOR
 * PICKER popover (the swatch popover), available on ANY solid color: token
 * bound AND plain hex.
 *
 * The modifier UI lives behind the picker's "Advanced" disclosure (a `Settings2`
 * toggle). Tests open the color picker off the fill swatch, expand Advanced, and
 * drive the modifier controls — asserting against `doc.scene` (the resolved fill
 * paint + the `valueSources` entry), never callback spies.
 *
 * Covers:
 *  - PLAIN color + modifier: creates a literal-source entry AND darkens the paint.
 *  - base shows in the picker (not the compounded/darkened color).
 *  - editing the base keeps the modifier (resolved = modifier(newBase)).
 *  - remove on a plain color DROPS the entry entirely (back to a plain fill).
 *  - BOUND color still works: add darken → entry { source:'{brand}', modifier };
 *    remove keeps the binding entry { source:'{brand}' }.
 */
import { describe, expect, it, afterEach } from 'vitest';
import {
  act,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { rgbaToHex, type RGBA, type SolidPaint } from '@repo/paint';
import { parseTokenId, type ColorModifier } from '@repo/engine/tokens';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { applyToken } from '@/features/editor/core/operations/values/apply';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../_test-utils';

const SET_ID = 'colors';
const TOKEN_PATH = 'brand';
const VAR_ID = parseTokenId('var_brand');
// A mid blue so darken/mix produce a clearly different RGBA.
const BRAND_HEX = '#3366ccff';
// A mid grey plain fill — darken visibly drops its luma.
const PLAIN_COLOR: RGBA = { r: 0.85, g: 0.85, b: 0.85, a: 1 };
const DOCUMENT_GREEN: RGBA = { r: 0, g: 1, b: 0, a: 1 };

interface Seeded {
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'];
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'];
  nodeId: string;
}

/** Render FillInputs for a single rect whose fill is bound to {brand}. */
async function setupBoundFill(): Promise<Seeded> {
  const rendered = await renderWithDoc(<div />, {
    setup: (doc) => {
      doc.tokenStore.addSet({
        id: SET_ID,
        name: 'Colors',
        tokens: {
          [VAR_ID]: {
            id: VAR_ID,
            setId: SET_ID,
            path: TOKEN_PATH,
            name: TOKEN_PATH,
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

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);

  // Bind fill[0]'s paint to {brand} — mirror useTokenPicker.bind.
  const fill = page.sceneGraph.getNode(rect.id)?.components.fills?.fills[0];
  const fillKey = fill?.referenceId ?? 'fill-0';
  await doc.atomic('Bind token', () => {
    applyToken(
      rect.id,
      { name: TOKEN_PATH, type: 'color' },
      { tokenStore: doc.tokenStore },
      {
        target: { kind: 'fill', fillKey, field: 'paint' },
      },
    );
  });

  const documentColorSource = createNode('rect', {
    transform: { x: 120, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(documentColorSource);
  page.sceneGraph.updateCollectionItem(
    documentColorSource.id,
    'fills',
    page.sceneGraph.getNode(documentColorSource.id)!.components.fills!.fills[0]!
      .referenceId!,
    {
      paint: { type: 'solid', color: DOCUMENT_GREEN },
    },
  );

  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[rect.id]} component={FillInputs} />,
  );

  return { doc, user, nodeId: rect.id };
}

/** Render FillInputs for a single rect whose fill is a PLAIN grey (no binding). */
async function setupPlainFill({
  color = PLAIN_COLOR,
  opacity = 1,
}: {
  color?: RGBA;
  opacity?: number;
} = {}): Promise<Seeded> {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;

  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);
  // Give it a clearly-coloured plain fill.
  page.sceneGraph.updateCollectionItem(
    rect.id,
    'fills',
    page.sceneGraph.getNode(rect.id)!.components.fills!.fills[0]!.referenceId!,
    {
      paint: { type: 'solid', color },
      opacity,
    },
  );

  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[rect.id]} component={FillInputs} />,
  );

  return { doc, user, nodeId: rect.id };
}

function readFillEntry(s: Seeded) {
  const page = s.doc.getPages()[0]!;
  const node = page.sceneGraph.getNode(s.nodeId);
  const sources = node?.components.valueSources?.sources ?? {};
  const key = Object.keys(sources).find(
    (k) => k.startsWith('fill:') && k.endsWith(':paint'),
  );
  return key ? sources[key] : undefined;
}

function readFillPaint(s: Seeded): SolidPaint {
  const page = s.doc.getPages()[0]!;
  const paint = page.sceneGraph.getNode(s.nodeId)?.components.fills?.fills[0]
    ?.paint;
  if (!paint || paint.type !== 'solid')
    throw new Error('expected solid fill paint');
  return paint;
}

function readFillOpacity(s: Seeded): number {
  return (
    s.doc.getPages()[0]!.sceneGraph.getNode(s.nodeId)?.components.fills
      ?.fills[0]?.opacity ?? 1
  );
}

function luma(p: SolidPaint): number {
  return p.color.r + p.color.g + p.color.b;
}

/**
 * Open the color picker through the first fill's named color control, on its
 * paint editor. A BOUND colour's swatch opens the picker on its Tokens tab;
 * going back to Solid changes nothing, so the binding survives.
 */
async function openColorPicker(s: Seeded) {
  await s.user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
  const picker = await screen.findByRole('dialog', { name: 'Color picker' });
  const tokens = within(picker).queryByRole('button', { name: 'Tokens' });
  if (tokens?.getAttribute('aria-pressed') === 'true') {
    await s.user.click(within(picker).getByRole('button', { name: 'Solid' }));
  }
}

/** Toggle the Advanced disclosure inside the open color picker. */
async function openAdvanced(s: Seeded) {
  await s.user.click(
    screen.getByRole('button', { name: /Show advanced color options/i }),
  );
}

async function chooseModifier(s: Seeded, type: string) {
  await s.user.click(screen.getByRole('button', { name: type }));
}

describe('Fill row layout', () => {
  afterEach(() => {
    setCurrentLocalScene(null);
    cleanup();
  });

  it('displays a solid fill hex value in uppercase', async () => {
    await setupPlainFill();

    expect(screen.getByDisplayValue('#D9D9D9')).toBeTruthy();
  });

  it.each([false, true])(
    'shows Color on the fill field with a token bound: %s',
    async (bound) => {
      const { user } = await (bound ? setupBoundFill() : setupPlainFill());
      const hex = screen.getByRole('textbox', {
        name: 'Hex color: Fill 1 color',
      });
      const color = hex.closest('[data-tooltip-field]');
      expect(color).toBeTruthy();

      act(() => screen.getByRole('button', { name: 'Fill 1 color' }).focus());
      await user.hover(color!);
      const colorHint = await screen.findByRole('tooltip', { hidden: true });
      expect(colorHint.textContent).toBe('Color');

      await user.unhover(color!);
      await user.hover(screen.getByRole('textbox', { name: 'Fill 1 opacity' }));
      const opacityHint = await screen.findByRole('tooltip', { hidden: true });
      expect(opacityHint.textContent).toBe('Opacity');
    },
  );

  it('uses standard panel typography and right-aligns the hex value', async () => {
    await setupPlainFill();

    const hex = screen.getByDisplayValue('#D9D9D9');
    expect(hex.classList.contains('text-right')).toBe(true);
    expect(hex.classList.contains('text-left')).toBe(false);
    expect(hex.classList.contains('text-control')).toBe(true);
    expect(hex.classList.contains('tracking-wide')).toBe(true);
    expect(hex.classList.contains('font-mono')).toBe(false);
  });

  it('keeps the token glyph separate from the editable colour value', async () => {
    await setupPlainFill();

    const control = screen.getByRole('button', {
      name: 'Token binding: Fill 1 color',
    });
    expect(control.getAttribute('value')).toBe('unbound');
    expect(control.textContent).toBe('');
    expect(control.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByRole('textbox', { name: 'Hex color: Fill 1 color' }),
    ).toBeTruthy();
  });

  it('uses a slightly larger visibility icon for paint rows', async () => {
    await setupPlainFill();

    const visibility = screen.getByRole('button', { name: 'Hide fill 1' });
    expect(visibility.querySelector('svg')?.getAttribute('width')).toBe('13');
  });

  it('renders color and opacity as two surfaces side by side, with no rule between', async () => {
    await setupPlainFill();

    const color = screen.getByDisplayValue(/#d9d9d9/i);
    const opacity = screen.getByLabelText('Fill 1 opacity');
    const colorSurface = color.closest('[style*="--panel-input-bg"]');
    const opacitySurface = opacity.closest('[style*="--panel-input-bg"]');

    expect(colorSurface).toBeTruthy();
    expect(opacitySurface).toBeTruthy();
    expect(opacitySurface).not.toBe(colorSurface);
    expect(
      opacitySurface && colorSurface?.parentElement?.contains(opacitySurface),
    ).toBe(true);
    expect(
      colorSurface?.parentElement?.querySelector('[aria-hidden="true"].w-px'),
    ).toBeNull();
  });

  it('binds opacity from the colour picker rather than from the row', async () => {
    const s = await setupPlainFill();

    expect(
      screen.queryByRole('button', { name: 'Token binding: Fill 1 opacity' }),
    ).toBeNull();

    await openColorPicker(s);
    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    const bind = within(picker).getByRole('button', {
      name: 'Token binding: Fill 1 opacity',
    });
    expect(bind.getAttribute('value')).toBe('unbound');

    await s.user.click(bind);
    const reopened = await screen.findByRole('dialog', {
      name: 'Color picker',
    });
    expect(
      within(reopened).getByRole('button', { name: 'Opacity tokens' }),
    ).toBeTruthy();
  });
});

describe('Fill row opacity integration', () => {
  afterEach(() => {
    setCurrentLocalScene(null);
    cleanup();
  });

  it('shows one effective solid opacity and normalizes storage only after an explicit edit', async () => {
    const s = await setupPlainFill({
      color: { ...PLAIN_COLOR, a: 0.5 },
      opacity: 0.8,
    });

    const inspectorOpacity = screen.getByLabelText(
      'Fill 1 opacity',
    ) as HTMLInputElement;
    expect(inspectorOpacity.value).toBe('40');

    await openColorPicker(s);

    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    expect(picker.style.width).toBe('264px');
    expect(picker.style.borderRadius).toBe('12px');
    expect(readFillPaint(s).color.a).toBe(0.5);
    expect(readFillOpacity(s)).toBe(0.8);

    const slider = screen.getByRole('slider', {
      name: 'Opacity',
    }) as HTMLDivElement & {
      setPointerCapture?: (pointerId: number) => void;
    };
    expect(slider.getAttribute('aria-valuenow')).toBe('40');
    slider.setPointerCapture = () => {};
    Object.defineProperty(slider, 'getBoundingClientRect', {
      value: () => new DOMRect(0, 0, 100, 12),
    });

    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 65 });
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 65 });

    await waitFor(() => expect(readFillOpacity(s)).toBeCloseTo(0.65, 5));
    expect(readFillPaint(s).color.a).toBe(1);
  });
});

describe('color picker — structured color modifier (bound + plain)', () => {
  afterEach(() => {
    setCurrentLocalScene(null);
    cleanup();
  });

  it('offers all modifier types immediately and creates the selected type', async () => {
    const s = await setupPlainFill();

    await openColorPicker(s);
    await openAdvanced(s);

    for (const name of ['Lighten', 'Darken', 'Alpha', 'Mix']) {
      expect(
        screen.getByRole('button', { name }).getAttribute('aria-pressed'),
      ).toBe('false');
    }

    await s.user.click(screen.getByRole('button', { name: 'Darken' }));

    await waitFor(() =>
      expect(readFillEntry(s)?.modifier).toEqual<ColorModifier>({
        type: 'darken',
        value: '0.2',
        space: 'srgb',
      }),
    );
    expect(
      screen
        .getByRole('button', { name: 'Darken' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByLabelText('Amount')).toBeTruthy();
  });

  it('uses the compact panel design system for advanced modifier controls', async () => {
    const s = await setupPlainFill();

    await openColorPicker(s);
    await openAdvanced(s);
    await s.user.click(screen.getByRole('button', { name: 'Lighten' }));

    const editor = screen.getByText('Modify').parentElement?.parentElement;
    expect(editor).toBeTruthy();
    expect(editor?.classList.contains('rounded-lg')).toBe(true);
    expect(editor?.classList.contains('border')).toBe(false);
    expect(editor?.getAttribute('style')).toContain('--panel-input-bg');

    for (const control of [
      screen.getByLabelText('Amount'),
      screen.getByLabelText('Space'),
    ]) {
      expect(control.classList.contains('w-full')).toBe(true);
    }
    expect(screen.queryByLabelText('Operation')).toBeNull();
  });

  it('routes Document Colors through the canonical bound-color detach path', async () => {
    const s = await setupBoundFill();
    expect(readFillEntry(s)?.source).toBe(`{${TOKEN_PATH}}`);
    await openColorPicker(s);
    await s.user.click(screen.getByRole('button', { name: 'Use #00FF00' }));

    await waitFor(() => expect(readFillEntry(s)).toBeUndefined());
    expect(readFillPaint(s).color).toEqual(DOCUMENT_GREEN);
  });

  it('adding a darken modifier to a PLAIN color creates a literal entry AND darkens the paint', async () => {
    const s = await setupPlainFill();
    const baseLuma = luma(readFillPaint(s));
    expect(readFillEntry(s)).toBeUndefined(); // no entry on a plain color

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    // The entry's source is the current hex as a LITERAL color source.
    expect(entry?.source).toBe('#d9d9d9ff');
    expect(entry?.modifier).toEqual<ColorModifier>({
      type: 'darken',
      value: '0.3',
      space: 'srgb',
    });

    // Resolved paint must be darker than the base grey.
    expect(luma(readFillPaint(s))).toBeLessThan(baseLuma);
  });

  it('shows the BASE color in the picker, not the compounded (darkened) value', async () => {
    const s = await setupPlainFill();

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.4');
    await s.user.keyboard('{Enter}');

    // The fill paint is now darker than the base, but the picker's hex input must
    // still show the BASE grey (#d9d9d9), not the darkened resolved color.
    expect(
      screen.getByRole('textbox', { name: 'Hex color' }).getAttribute('value'),
    ).toBe(rgbaToHex(PLAIN_COLOR).toUpperCase());
  });

  it('editing the base color in the picker keeps the modifier (resolved = modifier(newBase))', async () => {
    const s = await setupPlainFill();

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    // Change the base via the picker's hex field — should update entry.source and
    // KEEP the modifier.
    const hexInput = screen.getByRole('textbox', { name: 'Hex color' });
    await s.user.clear(hexInput);
    await s.user.type(hexInput, '#ff0000');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.source).toBe('#ff0000ff');
    expect(entry?.modifier).toEqual<ColorModifier>({
      type: 'darken',
      value: '0.3',
      space: 'srgb',
    });

    // Resolved = darken(#ff0000) → red, dimmer than full red.
    const paint = readFillPaint(s);
    expect(paint.color.r).toBeGreaterThan(paint.color.g);
    expect(paint.color.r).toBeLessThan(1); // darkened, not full red
  });

  it('batches a multi-tick literal-modifier color drag into one undo entry', async () => {
    const s = await setupPlainFill();
    const graph = s.doc.getPages()[0]!.sceneGraph;

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    // Production publishes the engine's live LocalScene before the picker can
    // begin a gesture; mirror that seam in this focused DOM integration test.
    setCurrentLocalScene(new LocalScene(graph));
    s.doc.undo.stopCapturing();
    const undoBefore = s.doc.undo.undoStackLength;
    const sourceBefore = readFillEntry(s)?.source;

    const surface = screen.getByRole('application', {
      name: 'Color saturation and brightness',
    }) as HTMLDivElement & {
      setPointerCapture?: (id: number) => void;
    };
    surface.setPointerCapture = () => {};
    Object.defineProperty(surface, 'getBoundingClientRect', {
      value: () => new DOMRect(0, 0, 100, 10),
    });
    fireEvent.pointerDown(surface, { pointerId: 1, clientX: 10 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 30 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 60 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 60 });

    await waitFor(() =>
      expect(readFillEntry(s)?.source).not.toBe(sourceBefore),
    );
    expect(s.doc.undo.undoStackLength - undoBefore).toBe(1);
  });

  it('removing the modifier on a PLAIN color drops the entry entirely', async () => {
    const s = await setupPlainFill();
    const baseLuma = luma(readFillPaint(s));

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    expect(readFillEntry(s)?.modifier).toBeDefined();
    expect(luma(readFillPaint(s))).toBeLessThan(baseLuma);

    // Remove — no value-source entry survives; paint == base grey. (The base is
    // reconstructed from the hex literal `#d9d9d9ff`, a lossy round-trip of 0.85,
    // so compare at 2 digits — far tighter than the darkened luma of ~1.45.)
    await s.user.click(screen.getByRole('button', { name: 'Remove' }));

    expect(readFillEntry(s)).toBeUndefined();
    expect(luma(readFillPaint(s))).toBeCloseTo(baseLuma, 2);
  });

  it('adding a darken modifier to a BOUND color persists it AND darkens the resolved paint', async () => {
    const s = await setupBoundFill();
    const baseLuma = luma(readFillPaint(s));

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.source).toBe(`{${TOKEN_PATH}}`);
    expect(entry?.modifier).toEqual<ColorModifier>({
      type: 'darken',
      value: '0.3',
      space: 'srgb',
    });
    expect(luma(readFillPaint(s))).toBeLessThan(baseLuma);
  });

  it('removing the modifier on a BOUND color keeps the binding entry', async () => {
    const s = await setupBoundFill();
    const baseLuma = luma(readFillPaint(s));

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    expect(readFillEntry(s)?.modifier).toBeDefined();

    await s.user.click(screen.getByRole('button', { name: 'Remove' }));

    const entry = readFillEntry(s);
    expect(entry?.source).toBe(`{${TOKEN_PATH}}`); // binding preserved
    expect(entry?.modifier).toBeUndefined();
    expect(luma(readFillPaint(s))).toBeCloseTo(baseLuma, 5);
  });

  it('switching the operation to mix with a mix color resolves correctly (bound)', async () => {
    const s = await setupBoundFill();
    const base = readFillPaint(s);

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Mix');

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.5');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.modifier?.type).toBe('mix');
    expect(entry?.modifier).toMatchObject({
      type: 'mix',
      value: '0.5',
      color: '#ffffffff',
    });
    // Mixing toward white raises luma.
    expect(luma(readFillPaint(s))).toBeGreaterThan(luma(base));
  });

  it('the mix-color "With" picker opens above the color-picker overlay and accepts input (bound)', async () => {
    const s = await setupBoundFill();

    await openColorPicker(s);
    await openAdvanced(s);
    await chooseModifier(s, 'Mix');

    const withRow = screen
      .getByText('With')
      .closest('label') as HTMLLabelElement;
    const withSwatch = within(withRow).getByRole('button', {
      name: 'Edit modifier mix color',
    });
    await s.user.click(withSwatch);

    const hexInput = await screen.findByDisplayValue(/^#?ffffff$/i);
    // The nested mix picker is the dialog popover wrapping the hex input; assert
    // the typed stacking contract places it above the parent picker.
    const popoverContainer = hexInput.closest(
      '[role="dialog"]',
    ) as HTMLDivElement;
    expect(popoverContainer.style.zIndex).toBe('1001');

    await s.user.clear(hexInput);
    await s.user.type(hexInput, '#000000');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.modifier?.type).toBe('mix');
    expect((entry?.modifier as { color?: string }).color).toBe('#000000ff');
  });
});

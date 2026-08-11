/**
 * Integration test — structured color modifiers in the property-panel COLOR
 * PICKER popover (the swatch popover), available on ANY solid color: variable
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
import React from 'react';
import {
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { rgbaToHex, type RGBA, type SolidPaint } from '@repo/paint';
import { parseVariableId, type ColorModifier } from '@repo/engine/variables';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { applyVariable } from '@/features/editor/core/operations/values/apply';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../_test-utils';

const SET_ID = 'colors';
const VAR_PATH = 'brand';
const VAR_ID = parseVariableId('var_brand');
// A mid blue so darken/mix produce a clearly different RGBA.
const BRAND_HEX = '#3366ccff';
// A mid grey plain fill — darken visibly drops its luma.
const PLAIN_COLOR: RGBA = { r: 0.85, g: 0.85, b: 0.85, a: 1 };
const DOCUMENT_GREEN: RGBA = { r: 0, g: 1, b: 0, a: 1 };

interface Seeded {
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'];
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'];
  container: HTMLElement;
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
          [VAR_ID]: {
            id: VAR_ID,
            setId: SET_ID,
            path: VAR_PATH,
            name: VAR_PATH,
            type: 'color',
            value: { type: 'color', source: BRAND_HEX },
          },
        },
      });
    },
  });
  const { doc, user, container } = rendered;

  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);

  // Bind fill[0]'s paint to {brand} — mirror useVariablePicker.bind.
  const fill = page.sceneGraph.getNode(rect.id)?.components.fills?.fills[0];
  const fillKey = fill?.referenceId ?? 'fill-0';
  await doc.atomic('Bind variable', () => {
    applyVariable(
      rect.id,
      { name: VAR_PATH, type: 'color' },
      { variableStore: doc.variableStore },
      {
        target: { kind: 'fill', fillKey, field: 'paint' },
      },
    );
  });

  const documentColorSource = createNode('rect', {
    transform: { x: 120, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(documentColorSource);
  page.sceneGraph.updateCollectionItem(documentColorSource.id, 'fills', 0, {
    paint: { type: 'solid', color: DOCUMENT_GREEN },
  });

  rendered.rerender(<FillInputs ids={[rect.id]} />);

  return { doc, user, container, nodeId: rect.id };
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
  const { doc, user, container } = rendered;

  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);
  // Give it a clearly-coloured plain fill.
  page.sceneGraph.updateCollectionItem(rect.id, 'fills', 0, {
    paint: { type: 'solid', color },
    opacity,
  });

  rendered.rerender(<FillInputs ids={[rect.id]} />);

  return { doc, user, container, nodeId: rect.id };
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
 * Open the color picker off the fill swatch. Its structural positioning and
 * clipping classes distinguish it from the section and row action buttons
 * without coupling the test to a particular radius or shadow.
 */
async function openColorPicker(s: Seeded) {
  const swatch = s.container.querySelector('button.relative.overflow-hidden');
  if (!swatch) throw new Error('no swatch button');
  await s.user.click(swatch);
}

/** Toggle the Advanced disclosure inside the open color picker. */
async function openAdvanced(s: Seeded) {
  await s.user.click(
    screen.getByRole('button', { name: /Show advanced color options/i }),
  );
}

/** Pick an Operation from the custom `Select`: open the trigger, click the
 *  option. (Replaces the native `<select>` + `selectOptions`.) */
async function chooseOperation(s: Seeded, optionName: string) {
  await s.user.click(screen.getByLabelText('Operation'));
  await s.user.click(await screen.findByRole('option', { name: optionName }));
}

describe('Fill row layout', () => {
  afterEach(() => {
    setCurrentLocalScene(null);
    cleanup();
  });

  it('displays a solid fill hex value in uppercase', async () => {
    await setupPlainFill();

    expect(screen.getByText('#D9D9D9')).toBeTruthy();
  });

  it('uses standard panel typography and right-aligns the hex value', async () => {
    await setupPlainFill();

    const hex = screen.getByText('#D9D9D9');
    expect(hex.classList.contains('text-right')).toBe(true);
    expect(hex.classList.contains('text-left')).toBe(false);
    expect(hex.classList.contains('text-label')).toBe(true);
    expect(hex.classList.contains('tracking-wide')).toBe(true);
    expect(hex.classList.contains('font-mono')).toBe(false);
  });

  it('does not add an extra right gap for the collapsed color action', async () => {
    await setupPlainFill();

    const action = screen.getByRole('button', { name: 'Bind color variable' });
    expect(action.classList.contains('-ml-1.5')).toBe(true);
    expect(action.classList.contains('group-hover:ml-0')).toBe(true);
  });

  it('uses a slightly larger visibility icon for paint rows', async () => {
    await setupPlainFill();

    const visibility = screen.getByRole('button', { name: 'Hide paint' });
    expect(visibility.querySelector('svg')?.getAttribute('width')).toBe('13');
  });

  it('renders color and opacity on separate input surfaces', async () => {
    await setupPlainFill();

    const color = screen.getByText(/#d9d9d9/i);
    const opacity = screen.getByLabelText('Opacity');
    const colorSurface = color.closest('[style*="--panel-input-bg"]');
    const opacitySurface = opacity.closest('[style*="--panel-input-bg"]');

    expect(colorSurface).toBeTruthy();
    expect(opacitySurface).toBeTruthy();
    expect(colorSurface).not.toBe(opacitySurface);
  });

  it('separates opacity with a divider and left-aligns its value', async () => {
    await setupPlainFill();

    const opacity = screen.getByLabelText('Opacity');
    const opacitySurface = opacity.closest('[style*="--panel-input-bg"]');
    const opacityColumn = opacitySurface?.parentElement?.parentElement;

    expect(opacityColumn?.classList.contains('border-l')).toBe(true);
    expect(opacityColumn?.classList.contains('pl-2')).toBe(true);
    expect(opacitySurface?.classList.contains('[&_input]:text-left')).toBe(
      true,
    );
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
      'Opacity',
    ) as HTMLInputElement;
    expect(inspectorOpacity.value).toBe('40');

    await openColorPicker(s);

    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    expect(picker.style.width).toBe('264px');
    expect(picker.style.borderRadius).toBe('10px');
    expect(readFillPaint(s).color.a).toBe(0.5);
    expect(readFillOpacity(s)).toBe(0.8);

    setCurrentLocalScene(new LocalScene(s.doc.getPages()[0]!.sceneGraph));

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

  it('uses the compact panel design system for advanced modifier controls', async () => {
    const s = await setupPlainFill();

    await openColorPicker(s);
    await openAdvanced(s);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));

    const editor = screen.getByText('Modify').parentElement?.parentElement;
    expect(editor).toBeTruthy();
    expect(editor?.classList.contains('rounded-lg')).toBe(true);
    expect(editor?.classList.contains('border')).toBe(false);
    expect(editor?.getAttribute('style')).toContain('--panel-input-bg');

    for (const control of [
      screen.getByLabelText('Operation'),
      screen.getByLabelText('Amount'),
      screen.getByLabelText('Space'),
    ]) {
      expect(control.classList.contains('w-full')).toBe(true);
    }
  });

  it('routes Document Colors through the canonical bound-color detach path', async () => {
    const s = await setupBoundFill();
    expect(readFillEntry(s)?.source).toBe(`{${VAR_PATH}}`);
    setCurrentLocalScene(new LocalScene(s.doc.getPages()[0]!.sceneGraph));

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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));

    await chooseOperation(s, 'Darken');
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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.4');
    await s.user.keyboard('{Enter}');

    // The fill paint is now darker than the base, but the picker's hex input must
    // still show the BASE grey (#d9d9d9), not the darkened resolved color.
    const baseHex = rgbaToHex(PLAIN_COLOR).replace('#', '');
    expect(
      screen.getByDisplayValue(new RegExp(`^#?${baseHex}$`, 'i')),
    ).toBeTruthy();
  });

  it('editing the base color in the picker keeps the modifier (resolved = modifier(newBase))', async () => {
    const s = await setupPlainFill();

    await openColorPicker(s);
    await openAdvanced(s);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    // Change the base via the picker's hex field — should update entry.source and
    // KEEP the modifier.
    const baseHex = rgbaToHex(PLAIN_COLOR).replace('#', '');
    const hexInput = screen.getByDisplayValue(
      new RegExp(`^#?${baseHex}$`, 'i'),
    );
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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Darken');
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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Darken');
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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));

    await chooseOperation(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    const entry = readFillEntry(s);
    expect(entry?.source).toBe(`{${VAR_PATH}}`);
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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Darken');
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await s.user.clear(amount);
    await s.user.type(amount, '0.3');
    await s.user.keyboard('{Enter}');

    expect(readFillEntry(s)?.modifier).toBeDefined();

    await s.user.click(screen.getByRole('button', { name: 'Remove' }));

    const entry = readFillEntry(s);
    expect(entry?.source).toBe(`{${VAR_PATH}}`); // binding preserved
    expect(entry?.modifier).toBeUndefined();
    expect(luma(readFillPaint(s))).toBeCloseTo(baseLuma, 5);
  });

  it('switching the operation to mix with a mix color resolves correctly (bound)', async () => {
    const s = await setupBoundFill();
    const base = readFillPaint(s);

    await openColorPicker(s);
    await openAdvanced(s);
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Mix');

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
    await s.user.click(screen.getByRole('button', { name: '+ Modify' }));
    await chooseOperation(s, 'Mix');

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

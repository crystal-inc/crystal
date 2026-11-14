import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { bindingTargetKey } from '@repo/engine/tokens';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet, getTestToken } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

function seed(doc: WorkspaceDoc) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const rect = createTestNode('rect');
  rect.id = 'rect';
  graph.addNode(rect);
  addTestSet(doc.tokenStore, {
    id: 'brand',
    name: 'Brand',
    tokens: {
      'brand.primary': {
        name: 'brand.primary',
        type: 'color',
        value: { type: 'color', source: '#3366ff' },
      },
    },
  });
}

const renderFills = () =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={['rect']} component={FillInputs} />,
    {
      setup: seed,
    },
  );

const sources = (doc: WorkspaceDoc) =>
  Object.values(
    doc.getPages()[0]!.sceneGraph.getNode('rect')?.components.valueSources
      ?.sources ?? {},
  );
const readout = () =>
  screen.getByRole('button', { name: 'Token binding: Fill 1 color' });

async function bindBrand(
  user: Awaited<ReturnType<typeof renderFills>>['user'],
) {
  await user.click(readout());
  const picker = await screen.findByRole('dialog', { name: 'Color picker' });
  expect(
    within(picker)
      .getByRole('button', { name: 'Tokens' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  await user.click(
    within(picker).getByRole('button', { name: 'brand.primary' }),
  );
}

describe('ColorInput — Tokens', () => {
  it('edits HEX directly and opens tokens only through the separate icon', async () => {
    const { doc, user } = await renderFills();
    const input = screen.getByRole('textbox', {
      name: 'Hex color: Fill 1 color',
    });
    const readPaint = () =>
      doc.getPages()[0]!.sceneGraph.getNode('rect')!.components.fills!.fills[0]!
        .paint;
    const original = readPaint();
    await user.click(input);
    expect(screen.queryByRole('dialog', { name: 'Color picker' })).toBeNull();
    await user.clear(input);
    await user.type(input, '369{Enter}');
    await waitFor(() =>
      expect(readPaint()).toEqual({
        type: 'solid',
        color: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
      }),
    );
    act(() => doc.undo.undo());
    await waitFor(() => expect(readPaint()).toEqual(original));
    expect(readout().textContent).toBe('');
    await bindBrand(user);
    await waitFor(() =>
      expect(readout().getAttribute('value')).toBe('brand.primary'),
    );
  });

  it('allows keyboard HEX editing of a bound color and restores its token on undo', async () => {
    const { doc, user } = await renderFills();
    await bindBrand(user);
    await waitFor(() =>
      expect(readout().getAttribute('value')).toBe('brand.primary'),
    );
    await user.keyboard('{Escape}');
    act(() => screen.getByRole('button', { name: 'Fill 1 color' }).focus());
    await user.tab();
    const input = screen.getByRole('textbox', {
      name: 'Hex color: Fill 1 color',
    });
    expect(document.activeElement).toBe(input);
    await user.clear(input);
    await user.type(input, 'f00{Escape}');
    expect(readout().getAttribute('value')).toBe('brand.primary');
    doc.undo.stopCapturing();
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'f00{Enter}');
    await waitFor(() =>
      expect(readout().getAttribute('value')).toBe('unbound'),
    );
    expect(input.getAttribute('value')).toBe('#FF0000');
    act(() => doc.undo.undo());
    await waitFor(() =>
      expect(readout().getAttribute('value')).toBe('brand.primary'),
    );
    expect(input.getAttribute('value')).toBe('#3366FF');
  });

  it('binds the selected gradient stop, preserves the gradient and supports undo', async () => {
    const { doc, user } = await renderFills();
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    const readFill = () =>
      doc.getPages()[0]!.sceneGraph.getNode('rect')!.components.fills!
        .fills[0]!;
    await waitFor(() => expect(readFill().paint.type).toBe('linear-gradient'));
    const original = readFill().paint;
    if (
      original.type === 'solid' ||
      original.type === 'image' ||
      original.type === 'program'
    )
      throw new Error('Expected gradient');
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 2' }));
    expect(
      screen.getByRole('button', { name: 'Fill 1 color' }).parentElement
        ?.textContent,
    ).toBe('Linear');
    await user.click(readout());
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'brand.primary' }));
    const key = bindingTargetKey({
      kind: 'fill',
      fillKey: readFill().referenceId!,
      field: 'paint',
      stopId: original.stops[1]!.id,
    });
    const readSources = () =>
      doc.getPages()[0]!.sceneGraph.getNode('rect')!.components.valueSources
        ?.sources;
    await waitFor(() =>
      expect(readSources()?.[key]?.source).toBe('{brand.primary}'),
    );
    expect(readFill().paint).toEqual({
      ...original,
      stops: [
        original.stops[0],
        { ...original.stops[1], color: { r: 0.2, g: 0.4, b: 1, a: 1 } },
      ],
    });
    expect(
      readSources()?.[
        bindingTargetKey({
          kind: 'fill',
          fillKey: readFill().referenceId!,
          field: 'paint',
        })
      ],
    ).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect(screen.getByRole('button', { name: 'Detach' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 1' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.queryByRole('button', { name: 'Detach' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 2' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('button', { name: 'Detach' })).toBeTruthy();
    act(() => doc.undo.undo());
    await waitFor(() => expect(readFill().paint).toEqual(original));
  });

  it('returns focus to the new pill after creating a solid color token from the Tokens tab', async () => {
    const { user } = await renderFills();
    await user.click(readout());
    await user.click(
      screen.getByRole('button', { name: 'Create token from this value' }),
    );
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    await user.type(within(editor).getByLabelText('Name'), 'brand.created');
    await user.click(within(editor).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(readout().getAttribute('value')).toBe('brand.created'),
    );
    await waitFor(() => expect(document.activeElement).toBe(readout()));
  });

  it('creates a color token from the selected stop and detaches it without replacing the gradient', async () => {
    const { doc, user } = await renderFills();
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    const readFill = () =>
      doc.getPages()[0]!.sceneGraph.getNode('rect')!.components.fills!
        .fills[0]!;
    await waitFor(() => expect(readFill().paint.type).toBe('linear-gradient'));
    const original = readFill().paint;
    if (
      original.type === 'solid' ||
      original.type === 'image' ||
      original.type === 'program'
    )
      throw new Error('Expected gradient');
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 2' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(
      screen.getByRole('button', { name: 'Create token from this value' }),
    );
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    await user.type(within(editor).getByLabelText('Name'), 'brand.stop');
    await user.click(within(editor).getByRole('button', { name: 'Create' }));
    const key = bindingTargetKey({
      kind: 'fill',
      fillKey: readFill().referenceId!,
      field: 'paint',
      stopId: original.stops[1]!.id,
    });
    const readSource = () =>
      doc.getPages()[0]!.sceneGraph.getNode('rect')!.components.valueSources
        ?.sources[key];
    await waitFor(() => expect(readSource()?.source).toBe('{brand.stop}'));
    expect(getTestToken(doc.tokenStore, 'brand', 'brand.stop')?.value).toEqual({
      type: 'color',
      source: '#000000ff',
    });
    expect(readFill().paint).toEqual(original);
    await waitFor(() => expect(document.activeElement).toBe(readout()));
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 2' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Detach' }));
    await waitFor(() => expect(readSource()).toBeUndefined());
    expect(readFill().paint).toEqual(original);
  });

  it('the token icon opens the Tokens tab and a Token binds the fill', async () => {
    const { doc, user } = await renderFills();
    expect(readout().getAttribute('value')).toBe('unbound');

    await bindBrand(user);

    await waitFor(() =>
      expect(sources(doc)).toContainEqual(
        expect.objectContaining({ source: '{brand.primary}' }),
      ),
    );
    expect(readout().getAttribute('value')).toBe('brand.primary');
    expect(readout().textContent).toContain('primary');
    expect(screen.getByRole('dialog', { name: 'Color picker' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Color picker' })).toBeNull();
  });

  it("the pill's ✕ detaches the colour", async () => {
    const { doc, user } = await renderFills();
    await bindBrand(user);
    await waitFor(() => expect(sources(doc).length).toBeGreaterThan(0));

    await user.click(
      screen.getByRole('button', { name: 'Detach token from Fill 1 color' }),
    );

    await waitFor(() =>
      expect(
        sources(doc).some((entry) => entry.source === '{brand.primary}'),
      ).toBe(false),
    );
  });

  it('the swatch opens the paint editor unbound and the Tokens tab once bound', async () => {
    const { doc, user } = await renderFills();
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    expect(
      screen.queryByRole('searchbox', { name: 'Search tokens' }),
    ).toBeNull();
    await user.keyboard('{Escape}');

    await bindBrand(user);
    await waitFor(() => expect(sources(doc).length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    expect(
      await screen.findByRole('searchbox', { name: 'Search tokens' }),
    ).toBeTruthy();
  });

  it('right-click → Create token from value makes a colour Token from the fill and binds it', async () => {
    const { doc, user } = await renderFills();
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Fill 1 color' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Create token from value' }),
    );
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(editor).getByLabelText('Name'),
      ),
    );
    await user.keyboard('brand.fill');
    await user.click(within(editor).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(sources(doc)).toContainEqual(
        expect.objectContaining({ source: '{brand.fill}' }),
      ),
    );
    expect(getTestToken(doc.tokenStore, 'brand', 'brand.fill')?.value).toEqual({
      type: 'color',
      source: '#c4c4c4', // createTestNode('rect')'s default fill
    });
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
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
  renderWithDoc(<PropertyPanelSelectionHarness ids={['rect']} component={FillInputs} />, {
    setup: seed,
  });

const sources = (doc: WorkspaceDoc) =>
  Object.values(
    doc.getPages()[0]!.sceneGraph.getNode('rect')?.components.valueSources?.sources ?? {},
  );
const readout = () => screen.getByRole('button', { name: 'Token binding: Fill 1 color' });

async function bindBrand(user: Awaited<ReturnType<typeof renderFills>>['user']) {
  await user.click(readout());
  const picker = await screen.findByRole('dialog', { name: 'Color picker' });
  expect(within(picker).getByRole('button', { name: 'Tokens' }).getAttribute('aria-pressed')).toBe('true');
  await user.click(within(picker).getByRole('button', { name: 'brand.primary' }));
}

describe('ColorInput — Tokens', () => {
  it('the colour value opens the picker on its Tokens tab, and a Token binds the fill', async () => {
    const { doc, user } = await renderFills();
    expect(readout().getAttribute('value')).toBe('unbound');

    await bindBrand(user);

    await waitFor(() =>
      expect(sources(doc)).toContainEqual(expect.objectContaining({ source: '{brand.primary}' })),
    );
    expect(readout().getAttribute('value')).toBe('brand.primary');
    expect(readout().textContent).toContain('primary');
    expect(screen.queryByRole('dialog', { name: 'Color picker' })).toBeNull();
  });

  it("the pill's ✕ detaches the colour", async () => {
    const { doc, user } = await renderFills();
    await bindBrand(user);
    await waitFor(() => expect(sources(doc).length).toBeGreaterThan(0));

    await user.click(screen.getByRole('button', { name: 'Detach token from Fill 1 color' }));

    await waitFor(() =>
      expect(sources(doc).some((entry) => entry.source === '{brand.primary}')).toBe(false),
    );
  });

  it('the swatch opens the paint editor unbound and the Tokens tab once bound', async () => {
    const { doc, user } = await renderFills();
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    expect(screen.queryByRole('searchbox', { name: 'Search tokens' })).toBeNull();
    await user.keyboard('{Escape}');

    await bindBrand(user);
    await waitFor(() => expect(sources(doc).length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    expect(await screen.findByRole('searchbox', { name: 'Search tokens' })).toBeTruthy();
  });

  it('a typed Property source in the Tokens tab binds the fill', async () => {
    const { doc, user } = await renderFills();
    await user.click(readout());
    const picker = await screen.findByRole('dialog', { name: 'Color picker' });
    const source = within(picker).getByRole('textbox', { name: 'Property source' });

    await user.click(source);
    await user.type(source, '{{brand.primary}');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(sources(doc)).toContainEqual(expect.objectContaining({ source: '{brand.primary}' })),
    );
    expect(readout().getAttribute('value')).toBe('brand.primary');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Color picker' })).toBeNull());
  });

  it('right-click → Create token from value makes a colour Token from the fill and binds it', async () => {
    const { doc, user } = await renderFills();
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Fill 1 color' }) });
    await user.click(await screen.findByRole('menuitem', { name: 'Create token from value' }));
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    await waitFor(() => expect(document.activeElement).toBe(within(editor).getByLabelText('Name')));
    await user.keyboard('brand.fill');
    await user.click(within(editor).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(sources(doc)).toContainEqual(expect.objectContaining({ source: '{brand.fill}' })),
    );
    expect(getTestToken(doc.tokenStore, 'brand', 'brand.fill')?.value).toEqual({
      type: 'color',
      source: '#c4c4c4', // createTestNode('rect')'s default fill
    });
  });
});

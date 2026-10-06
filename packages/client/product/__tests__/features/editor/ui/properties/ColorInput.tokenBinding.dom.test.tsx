import type { ComponentProps } from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

const anchors = vi.hoisted((): { elements: HTMLElement[] } => ({
  elements: [],
}));

// Observe the adapter boundary while rendering the real color picker and its positioning.
vi.mock(
  '@/features/editor/ui/values/color/EditorColorPickerPopover',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/editor/ui/values/color/EditorColorPickerPopover')
      >();
    return {
      ...actual,
      EditorColorPickerPopover(
        props: ComponentProps<typeof actual.EditorColorPickerPopover>,
      ) {
        anchors.elements.push(props.anchorElement);
        return <actual.EditorColorPickerPopover {...props} />;
      },
    };
  },
);

function seed(doc: WorkspaceDoc) {
  setCurrentDoc(doc);
  const page = attachLiveTestScene(doc);
  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  rect.id = 'color-rect';
  page.sceneGraph.addNode(rect);
  addTestSet(doc.tokenStore, {
    id: 'colors',
    name: 'Colors',
    tokens: {
      'color.red': {
        name: 'color.red',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      },
      'color.blue': {
        name: 'color.blue',
        type: 'color',
        value: { type: 'color', source: '#0000ff' },
      },
    },
  });
}

function ColorField() {
  return (
    <div data-app-shell-right-panel-surface>
      <PropertyPanelSelectionHarness
        ids={['color-rect']}
        component={FillInputs}
      />
    </div>
  );
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  anchors.elements = [];
});

it('keeps the real color picker on a connected anchor while trying token values', async () => {
  const { doc, user } = await renderWithDoc(<ColorField />, { setup: seed });
  const initialReadout = screen.getByRole('button', {
    name: 'Token binding: Fill 1 color',
  });
  await user.click(initialReadout);
  const picker = await screen.findByRole('dialog', { name: 'Color picker' });
  const search = within(picker).getByRole('searchbox', {
    name: 'Search tokens',
  });
  await user.type(search, 'color.');
  await user.click(within(picker).getByRole('button', { name: 'color.red' }));
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Fill 1 color' })
        .getAttribute('value'),
    ).toBe('color.red'),
  );
  expect(initialReadout.isConnected).toBe(false);
  expect(screen.getByRole('dialog', { name: 'Color picker' })).toBe(picker);
  expect(anchors.elements.at(-1)?.isConnected).toBe(true);
  expect(
    anchors.elements.at(-1)?.closest('[data-app-shell-right-panel-surface]'),
  ).not.toBeNull();
  await user.click(within(picker).getByRole('button', { name: 'color.blue' }));
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Fill 1 color' })
        .getAttribute('value'),
    ).toBe('color.blue'),
  );
  expect(
    doc.getPages()[0]!.sceneGraph.getNode('color-rect')?.components.fills
      ?.fills[0]?.paint,
  ).toMatchObject({
    type: 'solid',
    color: { r: 0, g: 0, b: 1, a: 1 },
  });
  expect(anchors.elements.at(-1)?.isConnected).toBe(true);
  expect(search.getAttribute('value')).toBe('color.');
  await user.keyboard('{Escape}');
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Color picker' })).toBeNull(),
  );
});

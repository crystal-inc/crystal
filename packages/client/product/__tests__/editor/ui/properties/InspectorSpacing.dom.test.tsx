import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { TokenThemeOverrideField } from '@/features/editor/ui/properties/sections/TokenThemeOverrideField';

vi.mock('@/features/tokens/shared/hooks', () => ({
  useTokenThemeOverrides: () => ({
    overrides: {},
    themeGroups: new Map([
      ['scheme', { id: 'scheme', name: 'Scheme', themeIds: ['light'] }],
    ]),
    themes: new Map([['light', { id: 'light', name: 'Light', groupId: 'scheme', sets: [] }]]),
    setOverride: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
  vi.clearAllMocks();
});

async function renderNode(
  ui: React.ReactElement,
  type: Extract<NodeType, 'rect' | 'frame'> = 'rect',
  selected = false,
) {
  return renderWithDoc(ui, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      const node = createNode(type, {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      node.id = 'node';
      page.sceneGraph.addNode(node);
      attachSceneGraph(page.sceneGraph);
      if (selected) {
        useSelectionStore.getState().setSelection([nodeSceneTarget('node')]);
      }
    },
  });
}

describe('inspector product spacing', () => {
  it('keeps extra breathing room below the properties content', async () => {
    const { container } = await renderNode(<PrimaryPropertiesPanel />);
    const content = container.firstElementChild;

    expect(content?.classList.contains('pb-12')).toBe(true);
  });

  it('does not add top padding inside Effects', async () => {
    const { user } = await renderNode(
      <PropertyPanelSelectionHarness
        ids={['node']}
        component={EffectsInputs}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Add effect' }));
    await user.click(screen.getByRole('menuitem', { name: 'Drop Shadow' }));

    const header = screen.getByRole('button', {
      name: 'Effects',
    }).parentElement;
    const body = header?.nextElementSibling;
    const stack = body?.firstElementChild;

    expect(stack).not.toBeNull();
    expect(stack!.classList.contains('gap-1.5')).toBe(true);
    expect(stack!.classList.contains('pt-1.5')).toBe(false);
  });

  it('spends no category on the Theme override, and no row per Group', async () => {
    await renderNode(<TokenThemeOverrideField nodeId='node' />);

    // It is a FIELD now, carried inside Appearance — a heading and a
    // disclosure over one control spend a whole category saying the control's
    // name twice.
    expect(screen.queryByRole('button', { name: 'Theme Overrides' })).toBeNull();

    // And ONE control rather than a row per Token Theme Group: the Groups are
    // headers inside its menu, so a document with four of them still draws one
    // line here. `Scheme` is the mocked Group's name — a label column would
    // print it beside a menu that prints it already.
    expect(screen.queryByText('Scheme')).toBeNull();
    expect(
      screen.getAllByRole('combobox', { name: 'Theme overrides' }),
    ).toHaveLength(1);
  });

  it('says what the control is for when there is no Theme to report', async () => {
    await renderNode(<TokenThemeOverrideField nodeId='node' />);

    // Nothing overridden and no active Theme to inherit, so the summary has no
    // state to report and names its own job instead.
    expect(
      screen.getByRole('combobox', { name: 'Theme overrides' }).textContent,
    ).toContain('Select theme override');
  });

  it('uses stack gaps instead of margin wrappers in frame Layout', async () => {
    const { container } = await renderNode(
      <PrimaryPropertiesPanel />,
      'frame',
      true,
    );

    const transformSection = container.querySelector(
      '[data-transform-section]',
    );
    expect(transformSection).not.toBeNull();
    expect(transformSection?.querySelectorAll('.mb-2')).toHaveLength(0);
  });
});

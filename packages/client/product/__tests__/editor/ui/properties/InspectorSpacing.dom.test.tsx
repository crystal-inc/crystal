import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { TokenThemeOverrideSection } from '@/features/editor/ui/properties/sections/TokenThemeOverrideSection';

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

  it('does not duplicate the Section body inset in Theme Overrides', () => {
    render(<TokenThemeOverrideSection nodeId='node' />);
    const header = screen.getByRole('button', {
      name: 'Theme Overrides',
    }).parentElement;
    const body = header?.nextElementSibling;
    const stack = body?.firstElementChild;

    expect(stack).not.toBeNull();
    expect(stack!.classList.contains('px-3')).toBe(false);
    expect(stack!.classList.contains('pb-2')).toBe(false);
    expect(stack!.classList.contains('gap-1.5')).toBe(true);
    expect(
      screen.getByText('Scheme').classList.contains('text-editor-label-muted'),
    ).toBe(true);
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

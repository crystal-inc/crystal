import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { ModeOverrideSection } from '@/features/editor/ui/properties/sections/ModeOverrideSection';

vi.mock('@/features/variables/shared/hooks', () => ({
  useModeOverrides: () => ({
    overrides: {},
    collections: new Map([
      ['theme', { id: 'theme', name: 'Theme', modeIds: ['light'] }],
    ]),
    modes: new Map([['light', { id: 'light', name: 'Light' }]]),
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
      if (selected) useSelectionStore.getState().setSelection(['node']);
    },
  });
}

describe('inspector product spacing', () => {
  it('does not add top padding inside Effects', async () => {
    await renderNode(<EffectsInputs ids={['node']} />);
    const header = screen.getByRole('button', {
      name: 'Effects',
    }).parentElement;
    const body = header?.nextElementSibling;
    const stack = body?.firstElementChild;

    expect(stack).not.toBeNull();
    expect(stack!.classList.contains('gap-1.5')).toBe(true);
    expect(stack!.classList.contains('pt-1.5')).toBe(false);
  });

  it('does not duplicate the Section body inset in Mode Overrides', () => {
    render(<ModeOverrideSection nodeId='node' />);
    const header = screen.getByRole('button', {
      name: 'Mode Overrides',
    }).parentElement;
    const body = header?.nextElementSibling;
    const stack = body?.firstElementChild;

    expect(stack).not.toBeNull();
    expect(stack!.classList.contains('px-3')).toBe(false);
    expect(stack!.classList.contains('pb-2')).toBe(false);
    expect(stack!.classList.contains('gap-1.5')).toBe(true);
    expect(
      screen.getByText('Theme').classList.contains('text-editor-label-muted'),
    ).toBe(true);
  });

  it('uses stack gaps instead of margin wrappers in frame Layout', async () => {
    await renderNode(<PrimaryPropertiesPanel />, 'frame', true);

    const layoutHeader = await screen.findByRole('button', { name: 'Layout' });
    const body = layoutHeader.parentElement?.nextElementSibling;
    expect(body?.querySelectorAll('.mb-2')).toHaveLength(0);
  });
});

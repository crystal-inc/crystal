import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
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
  it('keeps the breathing room inside the scroll, not below the panel', async () => {
    const { container } = await renderNode(<PrimaryPropertiesPanel />);
    const content = container.firstElementChild;

    expect(content?.classList.contains('pb-12')).toBe(false);
    expect(content?.querySelector('.pb-12')).toBeTruthy();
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

  // The Token Theme override's own two spacing facts — that it spends no
  // category and draws no row per Token Theme Group, and what its summary says
  // with nothing to report — moved to
  // `sections/TokenThemeOverrideField.dom.test.tsx`. They lived here on a
  // module mock of the feature's own hook, which the testing conventions ban
  // and which meant neither of them touched the control's real semantics; and
  // the panel gate that decides whether the row is offered at all is the
  // control's subject, not this file's.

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

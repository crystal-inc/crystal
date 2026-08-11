import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { NodeNameInput } from '@/features/editor/ui/properties/sections/NodeNameInput';

afterEach(() => {
  cleanup();
  useActivePageStore.getState().setActivePageId(null);
});

async function renderIdentity() {
  return renderWithDoc(<NodeNameInput nodeId='rect' />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      });
      frame.id = 'frame';
      frame.name = 'Frame';
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      rect.id = 'rect';
      rect.name = 'Rectangle';
      page.sceneGraph.addNode(frame);
      page.sceneGraph.addNode(rect, frame.id);
      attachSceneGraph(page.sceneGraph);
      useActivePageStore.getState().setActivePageId(page.id);
    },
  });
}

describe('NodeNameInput visual contract', () => {
  it('uses the two-line identity header geometry from the compact redesign', async () => {
    await renderIdentity();

    const name = screen.getByText('Rectangle');
    const identity = name.parentElement?.parentElement;
    const createComponent = screen.getByRole('button', {
      name: 'Create component',
    });

    expect(identity).not.toBeNull();
    expect(identity!.classList.contains('gap-3')).toBe(true);
    expect(identity!.classList.contains('px-3')).toBe(true);
    expect(identity!.classList.contains('py-2.5')).toBe(true);
    expect(identity!.classList.contains('py-2')).toBe(false);
    expect(identity!.style.borderBottom).toBe('');
    expect(identity!.querySelector('svg[width="24"]')).not.toBeNull();
    expect(createComponent.classList.contains('text-editor-label-muted')).toBe(
      true,
    );
    expect(createComponent.classList.contains('opacity-50')).toBe(false);
    expect(screen.getByText('Page 1 › Frame')).toBeTruthy();
  });
});

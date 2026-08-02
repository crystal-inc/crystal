import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { NodeNameInput } from '@/features/editor/ui/properties/sections/NodeNameInput';

afterEach(() => cleanup());

async function renderIdentity() {
  return renderWithDoc(<NodeNameInput nodeId='rect' />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      rect.id = 'rect';
      rect.name = 'Rectangle';
      page.sceneGraph.addNode(rect);
      attachSceneGraph(page.sceneGraph);
    },
  });
}

describe('NodeNameInput visual contract', () => {
  it('uses the compact identity geometry and theme-safe muted colors', async () => {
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
    expect(identity!.querySelector('svg[width="24"]')).not.toBeNull();
    expect(createComponent.classList.contains('text-editor-label-muted')).toBe(
      true,
    );
    expect(createComponent.classList.contains('opacity-50')).toBe(false);
  });
});

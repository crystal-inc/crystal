import React from 'react';
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { createNode } from '@repo/engine/nodes';

afterEach(() => cleanup());

// Smoke test for the Mixed-indicator plumbing chain:
//   section → PropertyInput → Input.Provider.mixed → "Mixed" placeholder.
// Renders TransformInputs directly to avoid the PropertiesPanel provider
// stack — TransformInputs is the load-bearing consumer of the prop.
//
// X label is a string in TransformInputs, so PropertyInput forwards it as
// the input's accessible name → `getByLabelText('X')` works idiomatically.
describe('TransformInputs — Mixed indicator', () => {
  it('renders "Mixed" placeholder on X when two rects have different X', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({ ...createNode('rect', { transform: { x: 10 } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { transform: { x: 50 } }), id: 'b' });

    render(
      <WorkspaceDocProvider value={doc}>
        <TransformInputs ids={['a', 'b']} />
      </WorkspaceDocProvider>,
    );

    const xInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(xInput.value).toBe('');
    expect(xInput.placeholder).toBe('Mixed');
  });

  it('renders common value without "Mixed" when two rects share the same X', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({ ...createNode('rect', { transform: { x: 99 } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { transform: { x: 99 } }), id: 'b' });

    render(
      <WorkspaceDocProvider value={doc}>
        <TransformInputs ids={['a', 'b']} />
      </WorkspaceDocProvider>,
    );

    const xInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(xInput.value).toBe('99');
    expect(xInput.placeholder).toBe('');
  });
});

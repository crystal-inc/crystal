import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useFill } from '@/features/editor/ui/properties/hooks/useFill';
import { createNode } from '@repo/engine/nodes';
import { createDefaultFill } from '@repo/paint';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useFill', () => {
  it('returns the first node fills list for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { fills: { fills: [createDefaultFill()] } }),
      id: 'a',
    });

    const { result } = renderHook(() => useFill(['a']), { wrapper });
    expect(result.current.fills).toHaveLength(1);
  });

  it('addFill fans out across multi-selection ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [] } }), id: 'b' });

    const { result } = renderHook(() => useFill(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.addFill();
    });
    expect(page.sceneGraph.getNode('a')?.components.fills?.fills).toHaveLength(1);
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills).toHaveLength(1);
  });

  it('updateFill fans out to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { fills: { fills: [createDefaultFill()] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { fills: { fills: [createDefaultFill()] } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useFill(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.updateFill(0, { opacity: 0.25 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.fills?.fills[0]?.opacity).toBe(0.25);
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills[0]?.opacity).toBe(0.25);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.fills?.fills[0]?.opacity).toBe(1);
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills[0]?.opacity).toBe(1);
  });
});

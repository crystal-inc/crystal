import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useStroke } from '@/features/editor/ui/properties/hooks/useStroke';
import { createNode } from '@repo/engine/nodes';
import { createDefaultStroke } from '@repo/paint';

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

describe('useStroke', () => {
  it('returns the first node strokes list for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { strokes: { strokes: [createDefaultStroke()] } }),
      id: 'a',
    });

    const { result } = renderHook(() => useStroke(['a']), { wrapper });
    expect(result.current.strokes).toHaveLength(1);
  });

  it('addStroke fans out across multi-selection ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { strokes: { strokes: [] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { strokes: { strokes: [] } }), id: 'b' });

    const { result } = renderHook(() => useStroke(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.addStroke();
    });
    expect(page.sceneGraph.getNode('a')?.components.strokes?.strokes).toHaveLength(1);
    expect(page.sceneGraph.getNode('b')?.components.strokes?.strokes).toHaveLength(1);
  });

  it('updateStroke fans out to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { strokes: { strokes: [createDefaultStroke()] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { strokes: { strokes: [createDefaultStroke()] } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useStroke(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.updateStroke(0, { width: 5 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.strokes?.strokes[0]?.width).toBe(5);
    expect(page.sceneGraph.getNode('b')?.components.strokes?.strokes[0]?.width).toBe(5);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.strokes?.strokes[0]?.width).toBe(1);
    expect(page.sceneGraph.getNode('b')?.components.strokes?.strokes[0]?.width).toBe(1);
  });
});

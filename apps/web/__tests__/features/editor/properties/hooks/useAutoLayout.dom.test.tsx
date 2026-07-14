import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAutoLayout } from '@/features/editor/ui/properties/hooks/useAutoLayout';
import { createNode } from '@repo/engine/nodes';
import type { LayoutConfig } from '@repo/engine/layout';

const baseLayout: LayoutConfig = {
  mode: 'horizontal',
  gap: 8,
  paddingTop: 8,
  paddingRight: 8,
  paddingBottom: 8,
  paddingLeft: 8,
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  widthSizing: 'fixed',
  heightSizing: 'fixed',
};

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  setCurrentDoc(doc);
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useAutoLayout', () => {
  it('reports hasAutoLayout for a single layouted frame', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('frame', { children: { clipContent: true, layout: baseLayout } }),
      id: 'a',
    });

    const { result } = renderHook(() => useAutoLayout(['a']), { wrapper });
    expect(result.current.hasAutoLayout).toBe(true);
    expect(result.current.layout?.mode).toBe('horizontal');
  });

  it('multi-id setGap fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('frame', { children: { clipContent: true, layout: baseLayout } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('frame', { children: { clipContent: true, layout: baseLayout } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useAutoLayout(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.setGap(24);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.children?.layout?.gap).toBe(24);
    expect(page.sceneGraph.getNode('b')?.components.children?.layout?.gap).toBe(24);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.children?.layout?.gap).toBe(8);
    expect(page.sceneGraph.getNode('b')?.components.children?.layout?.gap).toBe(8);
  });
});

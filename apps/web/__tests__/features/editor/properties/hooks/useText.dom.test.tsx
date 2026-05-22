import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useText } from '@/features/editor/ui/properties/hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createNode } from '@repo/engine/nodes';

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

describe('useText', () => {
  it('returns the single text value for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('text'), id: 'a' });
    page.sceneGraph.updateComponent('a', 'text', { fontSize: 24, fontFamily: 'Inter' });

    const { result } = renderHook(() => useText(['a']), { wrapper });
    expect(result.current.exists).toBe(true);
    expect(result.current.fontSize).toBe(24);
    expect(result.current.fontFamily).toBe('Inter');
  });

  it('returns MIXED when font sizes differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('text'), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('text'), id: 'b' });
    page.sceneGraph.updateComponent('a', 'text', { fontSize: 12 });
    page.sceneGraph.updateComponent('b', 'text', { fontSize: 18 });

    const { result } = renderHook(() => useText(['a', 'b']), { wrapper });
    expect(result.current.fontSize).toBe(MIXED);
  });

  it('multi-id setFontSize fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('text'), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('text'), id: 'b' });
    page.sceneGraph.updateComponent('a', 'text', { fontSize: 12 });
    page.sceneGraph.updateComponent('b', 'text', { fontSize: 14 });

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useText(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.setFontSize(20);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.text?.fontSize).toBe(20);
    expect(page.sceneGraph.getNode('b')?.components.text?.fontSize).toBe(20);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.text?.fontSize).toBe(12);
    expect(page.sceneGraph.getNode('b')?.components.text?.fontSize).toBe(14);
  });
});

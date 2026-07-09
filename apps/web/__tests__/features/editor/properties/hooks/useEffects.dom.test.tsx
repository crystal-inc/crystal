import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useEffects } from '@/features/editor/ui/properties/hooks/useEffects';
import { createNode } from '@repo/engine/nodes';
import { BLACK, type Effect } from '@repo/paint';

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

const shadow: Effect = {
  type: 'dropShadow',
  visible: true,
  color: { ...BLACK },
  offset: { x: 0, y: 4 },
  radius: 4,
  spread: 0,
};

describe('useEffects', () => {
  it('returns the first node effects for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { effects: { effects: [shadow] } }),
      id: 'a',
    });

    const { result } = renderHook(() => useEffects(['a']), { wrapper });
    expect(result.current.effects).toHaveLength(1);
  });

  it('addEffect fans out across multi-selection ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { effects: { effects: [] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { effects: { effects: [] } }), id: 'b' });

    const { result } = renderHook(() => useEffects(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.addEffect('dropShadow');
    });
    expect(page.sceneGraph.getNode('a')?.components.effects?.effects).toHaveLength(1);
    expect(page.sceneGraph.getNode('b')?.components.effects?.effects).toHaveLength(1);
  });

  it('updateEffect fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { effects: { effects: [shadow] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { effects: { effects: [shadow] } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEffects(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.updateEffect(0, { radius: 12 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.effects?.effects[0]?.radius).toBe(12);
    expect(page.sceneGraph.getNode('b')?.components.effects?.effects[0]?.radius).toBe(12);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.effects?.effects[0]?.radius).toBe(4);
    expect(page.sceneGraph.getNode('b')?.components.effects?.effects[0]?.radius).toBe(4);
  });
});

import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useFill } from '@/features/editor/ui/properties/hooks/useFill';
import { createNode } from '@repo/engine/nodes';
import { createDefaultFill, type Fill } from '@repo/paint';

const solid = (r: number, g: number, b: number): Fill => ({
  paint: { type: 'solid', color: { r, g, b, a: 1 } },
  opacity: 1,
  visible: true,
});
const RED = solid(1, 0, 0);
const BLUE = solid(0, 0, 1);
const GREEN = solid(0, 1, 0);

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

describe('useFill — mixed (whole-section)', () => {
  it('reports mixed=true and empty fills when nodes carry different fill lists', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [RED] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [BLUE] } }), id: 'b' });

    const { result } = renderHook(() => useFill(['a', 'b']), { wrapper });
    expect(result.current.mixed).toBe(true);
    expect(result.current.fills).toHaveLength(0);
  });

  it('is NOT mixed when fills are visually identical but carry different referenceIds', async () => {
    // referenceId is a lazy per-node handle, excluded from equalFill — two nodes
    // with the same visible fill must read as uniform, never Mixed (otherwise any
    // multi-selection touched by a bind / modifier would falsely read Mixed).
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [{ ...RED, referenceId: 'r1' }] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [{ ...RED, referenceId: 'r2' }] } }), id: 'b' });

    const { result } = renderHook(() => useFill(['a', 'b']), { wrapper });
    expect(result.current.mixed).toBe(false);
    expect(result.current.fills).toHaveLength(1);
  });

  it('a single selection is never mixed', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [RED, BLUE] } }), id: 'a' });

    const { result } = renderHook(() => useFill(['a']), { wrapper });
    expect(result.current.mixed).toBe(false);
    expect(result.current.fills).toHaveLength(2);
  });

  it('collapseTo replaces every node\'s whole fill list with one paint in ONE undo', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    // Uneven, genuinely-mixed selection: a has TWO fills, b has one different.
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [RED, BLUE] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [GREEN] } }), id: 'b' });

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useFill(['a', 'b']), { wrapper });
    expect(result.current.mixed).toBe(true);

    await act(async () => {
      result.current.collapseTo({ type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } }, 0.5);
    });

    const fa = page.sceneGraph.getNode('a')?.components.fills?.fills;
    const fb = page.sceneGraph.getNode('b')?.components.fills?.fills;
    expect(fa).toHaveLength(1);
    expect(fb).toHaveLength(1);
    expect(fa?.[0]?.paint).toEqual({ type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } });
    expect(fa?.[0]?.opacity).toBe(0.5);
    expect(fb?.[0]?.opacity).toBe(0.5);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    // One undo restores the original uneven lists — the collapse was one action.
    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.fills?.fills).toHaveLength(2);
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills).toHaveLength(1);
  });

  it('clearAll removes every fill from every selected node', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [RED, BLUE] } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect', { fills: { fills: [GREEN] } }), id: 'b' });

    const { result } = renderHook(() => useFill(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.clearAll();
    });
    expect(page.sceneGraph.getNode('a')?.components.fills?.fills ?? []).toHaveLength(0);
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills ?? []).toHaveLength(0);
  });
});

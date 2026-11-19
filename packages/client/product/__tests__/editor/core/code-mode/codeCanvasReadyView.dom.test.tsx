import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  LocalScene,
  nodeSceneTarget,
  sceneTargetKey,
} from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { readAgentCanvasGeometry } from '@/features/agent/ui/agentCanvasGeometry';
import { useReadyForDevScope } from '@/features/editor/core/code-mode/CodeCanvasReadyScope';
import {
  readyForDevScope,
  toggleReadyForDev,
} from '@/features/editor/core/code-mode/readyForDev';
import { EMPTY_CANVAS_MARK_ID } from '@/features/editor/core/empty-canvas/emptyCanvasMark';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { CodeCanvasReadyView } from '@/features/editor/ui/editor/components/CodeCanvasReadyView';
import { buildLayerTreeProjection } from '@/features/editor/ui/layers/layerTreeProjection';

function ReadyView({ code }: { code: boolean }) {
  const scope = useReadyForDevScope(code);
  return scope ? <CodeCanvasReadyView scope={scope} selectOnEntry /> : null;
}

it('projects only ready content in Code and restores the same canvas in Design', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const other = createTestNode('frame');
  const section = createTestNode('section');
  const frame = createTestNode('frame');
  const sibling = createTestNode('frame');
  const child = createTestNode('frame');
  graph.addNode(other);
  graph.addNode(section);
  graph.addNode(frame, section.id);
  graph.addNode(sibling, section.id);
  graph.addNode(child, frame.id);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const detachGraph = view.attach();
  const local = new LocalScene(graph);
  const visibleChildren = (parentId: string | null) =>
    local
      .getEffectiveChildIds(parentId)
      .filter(
        (id) => local.getEffectiveNode(id)?.components.appearance.visible,
      );
  const setExcludedLabels = vi.fn();
  const restoreComponentSetOutlines = vi.fn();
  const hideComponentSetOutlines = vi.fn(() => restoreComponentSetOutlines);
  const detach = view.session.attachRenderer(
    {
      id: 'ready-content',
      hideComponentSetOutlines,
      containerLabels: {
        read: () => null,
        readWorkingIndicator: () => null,
        setWorkingFrames() {},
        setExcludedLabels,
        subscribe: () => () => {},
      },
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    local,
  );
  const { viewportSize, selection } = view.session.binding.state;
  const visible = { x: 40, y: 60, width: 600, height: 400 };
  viewportSize.getState().setSize(800, 600);
  viewportSize.getState().setVisible(visible, visible);
  const tree = (code: boolean) => (
    <CanvasSessionProvider value={view.session}>
      <ReadyView code={code} />
    </CanvasSessionProvider>
  );
  const mounted = render(tree(true));
  try {
    expect(hideComponentSetOutlines).toHaveBeenCalledOnce();
    expect(restoreComponentSetOutlines).not.toHaveBeenCalled();
    expect(view.session.state.isMultiSelectionBoxVisible?.()).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(
      'Mark a frame or section as Ready for dev in Design.',
    );
    expect(visibleChildren(null)).toEqual([EMPTY_CANVAS_MARK_ID]);
    expect(readAgentCanvasGeometry(view.session, child.id)).toBeNull();
    expect(local.getEffectiveChildIds(section.id)).toEqual([
      frame.id,
      sibling.id,
    ]);

    act(() => toggleReadyForDev(doc, frame.id));

    expect(screen.queryByRole('status')).toBeNull();
    expect(visibleChildren(null)).toEqual([section.id]);
    expect(visibleChildren(section.id)).toEqual([frame.id]);
    expect(visibleChildren(frame.id)).toEqual([child.id]);
    expect(readAgentCanvasGeometry(view.session, child.id)).not.toBeNull();
    expect(setExcludedLabels).toHaveBeenLastCalledWith(new Set([section.id]));
    const layers = buildLayerTreeProjection({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      rootIds: graph.getRootIds(),
      branchFilter: readyForDevScope(graph, [frame.id]),
      collapsedKeys: new Set([sceneTargetKey(nodeSceneTarget(frame.id))]),
    });
    expect(
      layers.map(({ node, depth, hasChildren }) => [
        node.id,
        depth,
        hasChildren,
      ]),
    ).toEqual([[frame.id, 0, true]]);
    expect(selection.getState().acceptsTarget(nodeSceneTarget(other.id))).toBe(
      false,
    );
    expect(selection.getState().acceptsTarget(nodeSceneTarget(frame.id))).toBe(
      true,
    );
    expect(selection.getState().acceptsTarget(nodeSceneTarget(child.id))).toBe(
      true,
    );

    act(() => toggleReadyForDev(doc, section.id));
    expect(visibleChildren(section.id)).toEqual([frame.id, sibling.id]);
    expect(setExcludedLabels).toHaveBeenLastCalledWith(new Set());

    act(() => {
      selection.getState().select(nodeSceneTarget(frame.id));
      toggleReadyForDev(doc, frame.id);
      toggleReadyForDev(doc, section.id);
    });
    expect(screen.queryByRole('status')).not.toBeNull();
    expect(visibleChildren(null)).toEqual([EMPTY_CANVAS_MARK_ID]);
    expect(selection.getState().selection.targets.size).toBe(0);

    mounted.rerender(tree(false));
    expect(restoreComponentSetOutlines).toHaveBeenCalledOnce();
    expect(view.session.state.isMultiSelectionBoxVisible?.()).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
    expect(visibleChildren(null)).toEqual([other.id, section.id]);
    expect(visibleChildren(section.id)).toEqual([frame.id, sibling.id]);
    expect(selection.getState().acceptsTarget(nodeSceneTarget(other.id))).toBe(
      true,
    );
    expect(graph.getRootIds()).toEqual([other.id, section.id]);

    act(() => {
      toggleReadyForDev(doc, other.id);
      toggleReadyForDev(doc, frame.id);
      selection.getState().select(nodeSceneTarget(sibling.id));
    });
    mounted.rerender(tree(true));
    expect(view.session.state.isMultiSelectionBoxVisible?.()).toBe(false);
    expect([...selection.getState().selection.targets.values()]).toEqual([
      nodeSceneTarget(other.id),
      nodeSceneTarget(frame.id),
    ]);
    act(() => selection.getState().deselect(nodeSceneTarget(frame.id)));
    mounted.rerender(tree(true));
    expect([...selection.getState().selection.targets.values()]).toEqual([
      nodeSceneTarget(other.id),
    ]);

    mounted.rerender(tree(false));
    mounted.rerender(tree(true));
    expect([...selection.getState().selection.targets.values()]).toEqual([
      nodeSceneTarget(other.id),
    ]);

    act(() => toggleReadyForDev(doc, section.id));
    const fresh = createTestNode('frame');
    act(() => graph.addNode(fresh, section.id));
    expect([...view.session.state.getSelection().targets.values()]).toEqual([
      nodeSceneTarget(other.id),
      nodeSceneTarget(fresh.id),
    ]);
  } finally {
    mounted.unmount();
    detach();
    detachGraph();
    view.close();
    await doc.destroy();
  }
});

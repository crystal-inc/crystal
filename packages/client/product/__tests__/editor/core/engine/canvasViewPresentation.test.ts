import { expect, it, vi } from 'vitest';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { createSelectionStore } from '@/features/editor/core/stores/selection';
import { presentCanvasView } from '@/features/editor/core/engine/canvasViewPresentation';

it('renders native preview selection and hover without publishing agent context, and restores the Design view', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'native-preview-selection',
  });
  const page = doc.getPages()[0]!;
  for (const id of ['design', 'preview'])
    page.sceneGraph.addNode({ ...createTestNode('rect'), id });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'main',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const source = view.session.binding.state.selection;
  source.getState().select(nodeSceneTarget('design'));
  source.getState().setHovered(nodeSceneTarget('design'));
  const before = source.getState();
  const preview = createSelectionStore(
    () => page.sceneGraph,
    () => {},
    view.session.binding.state.scene,
  );
  const notify = vi.fn();
  const stop = view.session.state.subscribe(notify);
  const release = presentCanvasView(source, preview);
  try {
    expect(view.session.state.isEditable()).toBe(false);
    expect(view.session.state.getContainerLabelVisibility?.()).toBe('visible');
    expect(view.session.state.getSelection().targets.size).toBe(0);
    preview.getState().select(nodeSceneTarget('preview'));
    preview.getState().setHovered(nodeSceneTarget('preview'));
    expect(view.session.state.getSelection().targets).toBe(
      preview.getState().selection.targets,
    );
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('preview'),
    );
    expect(source.getState()).toBe(before);
    const nested = createSelectionStore(
      () => page.sceneGraph,
      () => {},
      view.session.binding.state.scene,
    );
    const releaseNested = presentCanvasView(source, nested);
    expect(view.session.state.getSelection().targets.size).toBe(0);
    releaseNested();
    releaseNested();
    expect(view.session.state.getSelection().targets).toBe(
      preview.getState().selection.targets,
    );
    const calls = notify.mock.calls.length;
    release();
    release();
    expect(view.session.state.getSelection().targets).toBe(
      before.selection.targets,
    );
    expect(view.session.state.getSelection().hoveredTarget).toBe(
      before.hoveredTarget,
    );
    expect(view.session.state.getContainerLabelVisibility?.()).toBe('auto');
    expect(notify.mock.calls.length).toBe(calls + 1);
    preview.getState().clearSelection();
    expect(notify.mock.calls.length).toBe(calls + 1);
    const retire = presentCanvasView(source, preview);
    view.close();
    notify.mockClear();
    retire();
    expect(notify).not.toHaveBeenCalled();
  } finally {
    release();
    stop();
    view.close();
    await doc.destroy();
  }
});

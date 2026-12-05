import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import {
  captureCanvasViewSnapshot,
  decodeCanvasViewSnapshot,
} from '@/features/editor/core/workspace/canvasViewSnapshot';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import { connectCodeModeCanvas } from '@/features/editor/core/code-mode/codeModeCanvas';

it('saves the latest shared camera when the document closes in Code', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'code-mode-snapshot',
  });
  const page = doc.getPages()[0]!;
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
  const viewport = view.session.binding.state.viewport;
  const camera = { x: 100, y: 50, scale: 2 };
  viewport.getState().setViewport(camera);
  const owner = createCodeModePresentation();
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  const release = connectCodeModeCanvas(
    owner,
    view.session.binding.state,
    createEditorSpace(),
    () => true,
  );
  try {
    owner.setMode('code');
    viewport.getState().setViewport({ x: -99, y: 44, scale: 0.3 });
    const shared = { x: 301, y: 104, scale: 0.3 };
    const savedByParent = captureCanvasViewSnapshot(view.session);
    const saved = decodeCanvasViewSnapshot(
      JSON.parse(JSON.stringify(savedByParent)),
      doc.id,
    );
    expect(saved?.camera).toEqual(shared);
    viewport.getState().resetViewport();
    viewport.getState().restoreViewport(saved!.camera);
    expect(viewport.getState()).toMatchObject({ x: -99, y: 44, scale: 0.3 });
    release();
    expect(captureCanvasViewSnapshot(view.session).camera).toEqual(shared);
  } finally {
    view.close();
    await doc.destroy();
  }
});

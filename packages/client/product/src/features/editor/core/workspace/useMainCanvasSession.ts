import { resolveSceneTarget } from '@repo/engine/scene';
import { captureCanvasViewSnapshot } from './canvasViewSnapshot';
import { resolveMainOpening } from './mainOpening';
import { confirmSceneMirrorPage } from '../render-mirror/sceneMirrorPreview';
import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspaceViewIdentity } from './workspaceViewIdentity';
import { useWorkspaceSurface } from './useWorkspaceSurface';
import {
  createMainCanvasSession,
  registerMainCanvasSession,
} from './canvasSession';
import { createEditorSpace } from '../editor-space/editorSpace';
import { useEditorSpace } from './EditorSpaceContext';
import { followPageCameras } from './mainPageCameras';
import { getCanvasVisibleRect } from '../stores/canvasViewportSize';
import { revealAgentFirstContent } from './revealAgentFirstContent';

/** The ready main editor owns one content registration, without dormant split resources. */
export function useMainCanvasSession() {
  const doc = useWorkspaceDoc();
  const { key, legacyKey } = useWorkspaceViewIdentity();
  const surface = useWorkspaceSurface();
  const editor = useEditorSpace();
  const [ownedSpace] = useState(createEditorSpace);
  const space = editor?.space ?? ownedSpace;
  const [session] = useState(() =>
    createMainCanvasSession(
      doc,
      surface.signal,
      () => space.getFocusedCanvasSession()?.main === true,
      key,
    ),
  );
  useMountEffect(() => {
    const release = registerMainCanvasSession(space, session);
    const releaseReveal = revealAgentFirstContent(doc, session.binding.state);
    if (!editor?.persistenceEnabled)
      return () => {
        releaseReveal();
        release();
      };
    const ports = session.binding.state;
    const opening = resolveMainOpening({
      workspaceId: doc.id,
      key,
      legacyKey,
      savedView: editor.getMainViewState,
      firstPageId: doc.getUserPages()[0]?.id,
    });
    confirmSceneMirrorPage(key, opening.pageId);
    const { restoring } = opening;
    // Settle the opening page before pages follow their own cameras, so
    // opening it does not record the camera these ports held into another page.
    if (opening.pageId) ports.page.getState().setActivePageId(opening.pageId);
    const cameras = followPageCameras(doc, ports, opening.cameras);
    // The page's own camera; compatibility Main ports may still hold another
    // document's.
    const pageId = ports.page.getState().activePageId;
    if (pageId) cameras.show(pageId);
    // Publish only after restoring this file's camera. The same Main owner
    // publishes navigation, agent moves and page switches until unmount.
    const publishCamera = () => {
      confirmSceneMirrorPage(
        key,
        ports.page.getState().activePageId ?? undefined,
        ports.viewport.getState(),
      );
    };
    if (session.binding.isCurrent()) publishCamera();
    if (restoring) {
      // Restoring view UI does not choose a new source for creation properties.
      ports.selection.getState().restoreSelection({
        ...restoring.selection,
        targets: restoring.selection.targets.filter((target) =>
          resolveSceneTarget({
            pageId: restoring.pageId,
            graph: session.binding.getGraph(),
            components: doc.componentIndex,
            target,
          }),
        ),
      });
    } else {
      // Compatibility Main ports may still hold another document's selection.
      ports.selection.getState().clearSelection();
    }
    ports.selection.getState().setHovered(null);
    // Read when the editor space checkpoints, never on every camera frame.
    // Main's owned ports keep its own state while they serve another view.
    // Until the canvas is measured its camera is a placeholder no one saw:
    // the view saved before this open is kept (`undefined`) instead.
    const tracked = editor.trackMainViewState(key, () => {
      const visible = getCanvasVisibleRect(ports.viewportSize);
      if (visible.width === 0 || visible.height === 0) return undefined;
      return {
        ...captureCanvasViewSnapshot(session),
        pageCameras: cameras.capture(),
      };
    });
    const changed = () => {
      if (session.binding.isCurrent()) tracked.changed();
    };
    const cameraChanged = () => {
      if (!session.binding.isCurrent()) return;
      publishCamera();
      tracked.changed();
    };
    const releaseViewport = ports.viewport.subscribe(cameraChanged);
    const releaseSelection = ports.selection.subscribe((next, previous) => {
      if (next.selection !== previous.selection) changed();
    });
    const releasePage = ports.page.subscribe(cameraChanged);
    return () => {
      releaseViewport();
      releaseSelection();
      releasePage();
      tracked.release();
      cameras.release();
      releaseReveal();
      release();
    };
  });
  return { session, space, history: space.history };
}

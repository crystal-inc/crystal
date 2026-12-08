import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { resolveSceneTarget } from '@repo/engine/scene';
import {
  captureCanvasViewSnapshot,
  decodeCanvasViewSnapshot,
} from './canvasViewSnapshot';
import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspaceViewIdentity } from './workspaceViewIdentity';
import { editorTabWorkspaceKey } from '../editor-tabs/editorTabs';
import { useWorkspaceSurface } from './useWorkspaceSurface';
import {
  createMainCanvasSession,
  registerMainCanvasSession,
} from './canvasSession';
import { createEditorSpace } from '../editor-space/editorSpace';
import { useEditorSpace } from './EditorSpaceContext';
import { followPageCameras } from './mainPageCameras';
import { revealAgentFirstContent } from './revealAgentFirstContent';

/** The ready main editor owns one content registration, without dormant split resources. */
export function useMainCanvasSession() {
  const doc = useWorkspaceDoc();
  const { key, legacyKey } = useWorkspaceViewIdentity();
  const surface = useWorkspaceSurface();
  const editor = useEditorSpace();
  const tabOwner = useOptionalEditorTabsOwner();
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
    const initial = decodeCanvasViewSnapshot(
      editor.getMainViewState(key) ??
        (legacyKey ? editor.getMainViewState(legacyKey) : undefined),
      doc.id,
    );
    const snapshot = tabOwner?.controller.getSnapshot();
    const active = snapshot?.tabs.find(
      (tab) => tab.id === snapshot.activeTabId,
    )?.resource;
    const requestedPage =
      active?.kind === 'canvas' &&
      editorTabWorkspaceKey(active) === key &&
      doc.getPage(active.pageId)
        ? active.pageId
        : undefined;
    const restoringBrowser = active?.kind === 'browser';
    const ports = session.binding.state;
    if (requestedPage) ports.page.getState().setActivePageId(requestedPage);
    const restoring =
      initial &&
      doc.getPage(initial.pageId) &&
      (!requestedPage || requestedPage === initial.pageId) &&
      (!restoringBrowser ||
        ports.page.getState().activePageId === initial.pageId)
        ? initial
        : undefined;
    // Settle the opening page before pages follow their own cameras, so
    // opening it does not record the camera these ports held into another page.
    if (restoring && !restoringBrowser)
      ports.page.getState().setActivePageId(restoring.pageId);
    // The snapshot's own camera is its page's, also when another page opens.
    const cameras = followPageCameras(
      doc,
      ports,
      initial && { ...initial.pageCameras, [initial.pageId]: initial.camera },
    );
    if (restoring) {
      ports.viewport.getState().setViewport(restoring.camera);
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
      // Compatibility Main ports may still hold another document's camera/selection.
      const pageId = ports.page.getState().activePageId;
      if (pageId) cameras.show(pageId);
      ports.selection.getState().clearSelection();
    }
    ports.selection.getState().setHovered(null);
    // Read when the editor space checkpoints, never on every camera frame.
    // Main's owned ports keep its own state while they serve another view.
    const tracked = editor.trackMainViewState(key, () => ({
      ...captureCanvasViewSnapshot(session),
      pageCameras: cameras.capture(),
    }));
    const changed = () => {
      if (session.binding.isCurrent()) tracked.changed();
    };
    const releaseViewport = ports.viewport.subscribe(changed);
    const releaseSelection = ports.selection.subscribe((next, previous) => {
      if (next.selection !== previous.selection) changed();
    });
    const releasePage = ports.page.subscribe(changed);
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

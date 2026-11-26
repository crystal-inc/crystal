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
import { centerOriginInView } from '../operations/viewport/centerOriginInView';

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
    if (!editor?.persistenceEnabled) return release;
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
    let releaseCenter = () => {};
    if (requestedPage)
      session.binding.state.page.getState().setActivePageId(requestedPage);
    if (
      initial &&
      doc.getPage(initial.pageId) &&
      (!requestedPage || requestedPage === initial.pageId) &&
      (!restoringBrowser ||
        session.binding.state.page.getState().activePageId === initial.pageId)
    ) {
      if (!restoringBrowser)
        session.binding.state.page.getState().setActivePageId(initial.pageId);
      session.binding.state.viewport.getState().setViewport(initial.camera);
      // Restoring view UI does not choose a new source for creation properties.
      session.binding.state.selection.getState().restoreSelection({
        ...initial.selection,
        targets: initial.selection.targets.filter((target) =>
          resolveSceneTarget({
            pageId: initial.pageId,
            graph: session.binding.getGraph(),
            components: doc.componentIndex,
            target,
          }),
        ),
      });
    } else {
      // Compatibility Main ports may still hold another document's camera/selection.
      // A canvas with no remembered camera opens on the world origin.
      releaseCenter = centerOriginInView(session.binding.state);
      session.binding.state.selection.getState().clearSelection();
    }
    session.binding.state.selection.getState().setHovered(null);
    const save = () => {
      if (session.binding.isCurrent())
        editor.saveMainViewState(key, captureCanvasViewSnapshot(session));
    };
    const releaseViewport = session.binding.state.viewport.subscribe(save);
    const releaseSelection = session.binding.state.selection.subscribe(
      (next, previous) => {
        if (next.selection !== previous.selection) save();
      },
    );
    const releasePage = session.binding.state.page.subscribe(save);
    save();
    return () => {
      releaseCenter();
      save();
      releaseViewport();
      releaseSelection();
      releasePage();
      release();
    };
  });
  return { session, space, history: space.history };
}

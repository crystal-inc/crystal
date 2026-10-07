import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { createCanvasSession } from './canvasSession';
import { createSceneStore } from '../stores/scene';
import { createSelectionStore } from '../stores/selection';
import { createViewportStore } from '../stores/viewport';
import { createFrameLockStore } from '../stores/frameLock';
import { createActivePageStore } from '../stores/activePage';
import { createEditingStore } from '../stores/editing';
import { createCanvasViewportSizeStore } from '../stores/canvasViewportSize';
import { createRendererStatusStore } from '../stores/rendererStatus';
import { createLocalPresenceProvider } from '../engine/presenceProvider';
import { captureSelectionSnapshot } from './captureSelection';
import { createCreationPropertyCaptureContext } from '../creation-property-memory/currentCreationPropertyContext';
import { captureCreationProperties } from '../creation-property-memory/captureCurrentCreationProperties';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { captureTextCreationProperties } from '../text-creation-properties/captureTextCreationProperties';
import { creationPropertyNodes } from '../creation-property-memory/currentCreationPropertyContext';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { EditorViewDescriptor } from '../editor-space/editorSpace';
import { acquireTextHistoryOrigin } from './textHistoryOrigin';
import { attachFontLoadObserver } from '@repo/renderer';
import {
  ensureDocumentFontsResident,
  getSharedFontLoader,
} from '../fonts/bootstrapWebFonts';

/** A Page view borrows canonical data and owns only its view/renderer lifetime. */
export function createPageCanvasSession(
  document: WorkspaceDoc,
  page: WorkspacePage,
  descriptor: EditorViewDescriptor,
  acceptsCommands: () => boolean,
) {
  const controller = new AbortController();
  const scene = createSceneStore();
  scene.setState({
    graph: page.sceneGraph,
    version: page.sceneGraph.getVersion(),
    structuralVersion: page.sceneGraph.getStructuralVersion(),
  });
  const captureContext = createCreationPropertyCaptureContext(
    document,
    page,
    page.sceneGraph,
  );
  const selection = createSelectionStore(
    () => page.sceneGraph,
    (targets) => captureCreationProperties(targets, captureContext),
  );
  const viewport = createViewportStore(selection);
  const captureTextProperties = () => {
    const context = getActiveTextEditingContext();
    if (!context || !page.sceneGraph.getNode(context.nodeId)) return;
    captureTextCreationProperties({
      nodes: creationPropertyNodes(
        [nodeSceneTarget(context.nodeId)],
        captureContext,
      ),
      activeEditor: { nodeId: context.nodeId, state: context.view.state },
      isTokenResolvable: captureContext.isTokenResolvable,
    });
  };
  const editing = createEditingStore({
    getGraph: () => page.sceneGraph,
    getDocument: () => document,
    captureProperties: captureTextProperties,
    captureSelection: () => captureSelectionSnapshot(selection.getState()),
  });
  const activePage = createActivePageStore();
  activePage.getState().setActivePageId(page.id);
  const session = createCanvasSession({
    document,
    descriptor,
    captureTextProperties,
    signal: controller.signal,
    acceptsCommands,
    presence: createLocalPresenceProvider(),
    state: {
      scene,
      selection,
      viewport,
      editing,
      page: activePage,
      locks: createFrameLockStore(),
      viewportSize: createCanvasViewportSizeStore(),
      rendererStatus: createRendererStatusStore(),
    },
  });
  return {
    session,
    attach() {
      const releaseTextHistory = acquireTextHistoryOrigin(document);
      const releaseFonts = attachFontLoadObserver({
        scene: page.sceneGraph,
        loader: getSharedFontLoader(),
      });
      void ensureDocumentFontsResident(page).catch((error: unknown) =>
        console.warn('[side canvas] document font load failed', error),
      );
      const releaseGraph = page.sceneGraph.subscribeAll(() =>
        scene.setState({
          version: page.sceneGraph.getVersion(),
          structuralVersion: page.sceneGraph.getStructuralVersion(),
        }),
      );
      const releaseEditing = document.subscribeEditingSessions(() => {
        const id = document.getLocalEditingNodeId();
        editing
          .getState()
          ._setNodeIdFromYjs(
            id &&
              !controller.signal.aborted &&
              acceptsCommands() &&
              page.sceneGraph.getNodeLive(id)
              ? id
              : null,
          );
      });
      return () => {
        releaseGraph();
        releaseEditing();
        releaseFonts();
        releaseTextHistory();
        viewport.getState().cancelAnimation();
      };
    },
    close() {
      editing.getState().exitEditing();
      controller.abort();
      session.content.release();
    },
  };
}

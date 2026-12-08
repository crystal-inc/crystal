import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { frameOpeningView } from '../operations/viewport/frameOpeningView';
import { createCanvasSession } from './canvasSession';
import { createSceneStore, attachSceneGraph } from '../stores/scene';
import { createSelectionStore } from '../stores/selection';
import { createViewportStore } from '../stores/viewport';
import { createFrameLockStore } from '../stores/frameLock';
import { createActivePageStore } from '../stores/activePage';
import { createEditingStore } from '../stores/editing';
import { createCanvasViewportSizeStore } from '../stores/canvasViewportSize';
import { createRendererStatusStore } from '../stores/rendererStatus';
import { getDocumentPresence } from '../engine/presenceProvider';
import { captureSelectionSnapshot } from './captureSelection';
import { createCreationPropertyCaptureContext } from '../creation-property-memory/currentCreationPropertyContext';
import { captureCreationProperties } from '../creation-property-memory/captureCurrentCreationProperties';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { captureTextCreationProperties } from '../text-creation-properties/captureTextCreationProperties';
import { creationPropertyNodes } from '../creation-property-memory/currentCreationPropertyContext';
import { resolveSceneTarget, nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasViewSnapshot } from './canvasViewSnapshot';
import type { EditorViewDescriptor } from '../editor-space/editorSpace';
import { acquireTextHistoryOrigin } from './textHistoryOrigin';
import { attachFontLoadObserver } from '@repo/renderer';
import { scanDocFontUsages } from '@repo/engine/nodes';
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
  initial?: CanvasViewSnapshot,
  lifetimeSignal?: AbortSignal,
) {
  const controller = new AbortController();
  const scene = createSceneStore();
  scene.setState({
    graph: page.sceneGraph,
    attachmentToken: Symbol('page-canvas-attachment'),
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
    scene,
  );
  const viewport = createViewportStore(selection);
  const viewportSize = createCanvasViewportSizeStore();
  let releaseOpeningView = () => {};
  const restoresCamera =
    initial?.workspaceId === document.id &&
    initial.pageId === page.id &&
    Number.isFinite(initial.camera.x) &&
    Number.isFinite(initial.camera.y) &&
    Number.isFinite(initial.camera.scale) &&
    initial.camera.scale > 0;
  if (initial?.workspaceId === document.id && initial.pageId === page.id)
    selection.getState().restoreSelection(initial.selection);
  if (restoresCamera) viewport.getState().setViewport(initial.camera);
  // A page this view never showed opens as Main opens one.
  else
    releaseOpeningView = frameOpeningView(
      { viewport, viewportSize },
      () => page.sceneGraph,
    );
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
    isResourceCurrent: () =>
      lifetimeSignal?.aborted !== true && document.getPage(page.id) === page,
    presence: getDocumentPresence(document, descriptor.viewId),
    state: {
      scene,
      selection,
      viewport,
      editing,
      page: activePage,
      locks: createFrameLockStore(),
      viewportSize,
      rendererStatus: createRendererStatusStore(),
    },
  });
  return {
    session,
    attach() {
      const releaseGraph = attachSceneGraph(page.sceneGraph, scene);
      // Reconcile view-local state against the current canonical content on cold return.
      const previous = selection.getState();
      previous.setSelection(
        [...previous.selection.targets.values()].filter((target) =>
          resolveSceneTarget({
            pageId: page.id,
            graph: page.sceneGraph,
            components: document.componentIndex,
            target,
          }),
        ),
      );
      previous.setHovered(null);
      scene.setState({
        version: page.sceneGraph.getVersion(),
        structuralVersion: page.sceneGraph.getStructuralVersion(),
      });
      const releaseTextHistory = acquireTextHistoryOrigin(document);
      // One scan of the page's text serves the observer's attach-time probe
      // and the warm-up, which ask it the same question of the same scene.
      const fontUsages = scanDocFontUsages(page.sceneGraph);
      const releaseFonts = attachFontLoadObserver({
        scene: page.sceneGraph,
        loader: getSharedFontLoader(),
        initialUsages: fontUsages,
      });
      void ensureDocumentFontsResident(page, undefined, fontUsages).catch(
        (error: unknown) =>
          console.warn('[side canvas] document font load failed', error),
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
      releaseOpeningView();
      selection.getState().cancelSelectionInteraction();
      editing.getState().exitEditing();
      controller.abort();
      session.content.release();
    },
  };
}

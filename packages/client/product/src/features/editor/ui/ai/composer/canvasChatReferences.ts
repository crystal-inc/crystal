import { AGENT_MAX_SELECTED_IDS } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import {
  getCanvasViewPresentation,
  subscribeCanvasViewPresentation,
} from '@/features/editor/core/engine/canvasViewPresentation';
import type { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import type { AiPromptEditorHandle } from './AiPromptEditor';
import { connectCanvasReferencePruning } from './canvasReferencePruning';

/** Follow command focus, including late Space registrations and read-only canvas presentations. */
export function connectCanvasChatReferences(
  composer: () => AiPromptEditorHandle | null,
  main: CanvasViewStatePorts,
  space?: ReturnType<typeof createEditorSpace>,
  mainSession?: CanvasSession | null,
  mainDocument?: WorkspaceDoc | null,
) {
  const stopPruning = connectCanvasReferencePruning(
    composer,
    main,
    space,
    mainSession?.binding.document ?? mainDocument,
  );
  let source: CanvasViewStatePorts | null = null;
  let active: CanvasViewStatePorts | null | undefined;
  let stopView = () => {};
  const commit = (ports: CanvasViewStatePorts) => {
    if (source !== ports) return;
    composer()?.commitCanvasReference();
    source = null;
  };
  const connect = () => {
    const focusedId = space?.getFocusedViewId();
    const view = focusedId ? space?.getView(focusedId) : undefined;
    const mainFocused =
      !focusedId || view?.descriptor.resource.kind === 'canvas-preview';
    const session =
      view?.canvasSession?.() ?? (mainFocused ? mainSession : undefined);
    const ports = session?.binding.isCurrent()
      ? session.binding.state
      : mainFocused
        ? main
        : null;
    if (active === ports) return;
    stopView();
    if (source && source !== ports) commit(source);
    active = ports;
    if (!ports) return;

    const selectionPort = () =>
      getCanvasViewPresentation(ports.selection)?.selection ?? ports.selection;
    let selection = selectionPort();
    let version = selection.getState().selectionCommitVersion;
    const update = (restoring = false) => {
      if (session && !session.binding.isCurrent()) return;
      const graph = ports.scene.getState().graph;
      if (!graph) return;
      const nodes = [...sceneSelectionNodeIds(selection.getState().selection)]
        .slice(0, AGENT_MAX_SELECTED_IDS)
        .flatMap((id) => {
          const node = graph.getNode(id);
          return node ? [node] : [];
        });
      if (!restoring && !nodes.length && source !== ports) return;
      source = nodes.length ? ports : null;
      const pageId = ports.page.getState().activePageId;
      composer()?.updateCanvasReference(
        nodes.length
          ? {
              label:
                nodes.length === 1
                  ? nodes[0].name.trim() || nodes[0].id
                  : `${nodes.length} nodes`,
              nodeIds: nodes.map((node) => node.id),
              ...(session && pageId
                ? {
                    source: { documentId: session.binding.document.id, pageId },
                  }
                : {}),
            }
          : null,
        restoring,
      );
    };
    const changed = () => {
      const next = selectionPort();
      const nextVersion = next.getState().selectionCommitVersion;
      if (selection !== next) {
        commit(ports);
        selection = next;
        version = nextVersion;
        if (!next.getState().hasPendingSelectionInteraction()) update(true);
      } else if (version !== nextVersion) {
        version = nextVersion;
        update();
      }
    };
    const stopSelection = ports.selection.subscribe(changed);
    const stopPresentation = subscribeCanvasViewPresentation(
      ports.selection,
      changed,
    );
    const stopScene = ports.scene.subscribe((next, previous) => {
      if (next.attachmentToken !== previous.attachmentToken) commit(ports);
    });
    const stopPage = ports.page.subscribe((next, previous) => {
      if (next.activePageId !== previous.activePageId) commit(ports);
    });
    stopView = () => {
      stopSelection();
      stopPresentation();
      stopScene();
      stopPage();
    };
    if (!selection.getState().hasPendingSelectionInteraction()) update(true);
  };
  const stopSpace = space?.subscribe(connect);
  connect();
  return () => {
    stopPruning();
    stopSpace?.();
    stopView();
  };
}

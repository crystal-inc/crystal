import { useLayoutEffect, type RefObject } from 'react';
import { AGENT_MAX_SELECTED_IDS } from '@repo/api-contracts';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import {
  sceneSelectionNodeIds,
  type SceneSelection,
} from '@/features/editor/core/selection/sceneSelection';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import type { AiPromptEditorHandle } from './AiPromptEditor';

export function useCanvasChatReferences(
  composer: RefObject<AiPromptEditorHandle | null>,
) {
  const main = useCanvasPorts();
  const editor = useEditorSpace();
  const space = editor?.space;
  const side = editor?.side?.adapter.canvasSession?.()?.binding.state;

  useLayoutEffect(() => {
    let source: CanvasViewStatePorts | null = null;
    const commit = (ports: CanvasViewStatePorts) => {
      if (source !== ports) return;
      composer.current?.commitCanvasReference();
      source = null;
    };
    const update = (
      ports: CanvasViewStatePorts,
      selection: SceneSelection,
      restoring = false,
    ) => {
      const graph = ports.scene.getState().graph;
      if (!graph) return;

      const nodes = [...sceneSelectionNodeIds(selection)]
        .slice(0, AGENT_MAX_SELECTED_IDS)
        .flatMap((id) => {
          const node = graph.getNode(id);
          return node ? [node] : [];
        });
      if (!restoring && !nodes.length && source !== ports) return;
      source = nodes.length ? ports : null;
      composer.current?.updateCanvasReference(
        nodes.length
          ? {
              label:
                nodes.length === 1
                  ? nodes[0].name.trim() || nodes[0].id
                  : `${nodes.length} nodes`,
              nodeIds: nodes.map((node) => node.id),
            }
          : null,
        restoring,
      );
    };
    const subscribe = (ports: CanvasViewStatePorts) => {
      const unsubscribeScene = ports.scene.subscribe((next, previous) => {
        if (next.attachmentToken !== previous.attachmentToken) commit(ports);
      });
      const unsubscribePage = ports.page.subscribe((next, previous) => {
        if (next.activePageId !== previous.activePageId) commit(ports);
      });
      const unsubscribeSelection = ports.selection.subscribe(
        (next, previous) => {
          if (next.selectionCommitVersion !== previous.selectionCommitVersion)
            update(ports, next.selection);
        },
      );
      return () => {
        unsubscribeSelection();
        unsubscribePage();
        unsubscribeScene();
      };
    };
    const stopMain = subscribe(main);
    const stopSide = side && side !== main ? subscribe(side) : undefined;
    const focusedId = space?.getFocusedViewId();
    const focused = focusedId
      ? space?.getView(focusedId)?.canvasSession?.()
      : undefined;
    const ports = focused?.binding.isCurrent() ? focused.binding.state : main;
    const selection = ports.selection.getState();
    if (!selection.hasPendingSelectionInteraction())
      update(ports, selection.selection, true);
    return () => {
      stopMain();
      stopSide?.();
    };
  }, [composer, main, side, space]);
}

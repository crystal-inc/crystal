import type { BaseNode } from '@repo/engine/nodes';
import type { SceneTarget } from '@repo/engine/scene';
import {
  canToggleLayerAppearance,
  layerAppearanceToggleLabel,
  toggleLayerAppearance,
  type AppearanceToggle,
} from '../operations/toggleLayerAppearance';
import { captureSelectionSnapshot } from '../workspace/captureSelection';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { useSceneGraph } from './useSelectedScene';

/** One Layers row's eye and padlock: whether each can act, its label, and the act. */
export interface LayerAppearanceToggle {
  readonly canToggle: (field: AppearanceToggle) => boolean;
  readonly label: (field: AppearanceToggle) => string;
  readonly toggle: (field: AppearanceToggle) => void;
}

/** The appearance toggles of one layer, through `toggleLayerAppearance`. */
export function useLayerAppearanceToggle(
  target: SceneTarget,
  node: BaseNode,
): LayerAppearanceToggle {
  const ports = useCanvasPorts();
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const layer = { target, node };
  return {
    canToggle: (field) => canToggleLayerAppearance(field, layer),
    label: (field) => layerAppearanceToggleLabel(field, [node], 'layer'),
    toggle: (field) => {
      if (!graph) return;
      void toggleLayerAppearance(field, [layer], {
        graph,
        doc,
        subject: 'layer',
        captureSelection: () =>
          captureSelectionSnapshot(ports.selection.getState()),
      });
    },
  };
}

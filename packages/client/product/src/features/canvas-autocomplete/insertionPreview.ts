import { cloneNode } from '@repo/engine/nodes';
import type { LocalSceneView, OwnedLocalScene } from '@repo/engine/scene';
import type {
  CanvasInsertion,
  CanvasStyleSuggestion,
  CanvasSuggestion,
} from './continuation';

/** One ephemeral owner; other editor previews always take precedence. */
export function createInsertionPreview(getScene: () => LocalSceneView | null) {
  const owner = Symbol('canvas-autocomplete');
  let installed: {
    scene: LocalSceneView;
    capability: OwnedLocalScene;
    candidates: readonly (CanvasInsertion | CanvasStyleSuggestion)[];
  } | null = null;
  const clear = () => {
    const previous = installed;
    installed = null;
    previous?.capability.clear();
  };
  const isAvailable = () => {
    const scene = getScene();
    if (!scene || scene.isEmpty()) return true;
    if (scene !== installed?.scene) return false;
    const size = scene.size();
    return (
      size.ghosts ===
        installed.candidates.reduce(
          (sum, candidate) =>
            sum + (candidate.kind === 'insert' ? candidate.nodes.length : 0),
          0,
        ) &&
      size.overrides ===
        new Set(
          installed.candidates.flatMap((candidate) =>
            candidate.kind === 'style' ? candidate.targetIds : [],
          ),
        ).size &&
      !size.hidden &&
      !size.reparents &&
      !size.reorders
    );
  };
  return {
    owner,
    clear,
    isAvailable,
    sync(value: CanvasSuggestion | readonly CanvasSuggestion[] | null) {
      const candidates = (
        value === null ? [] : 'id' in value ? [value] : value
      ).filter(
        (candidate): candidate is CanvasInsertion | CanvasStyleSuggestion =>
          candidate.kind === 'insert' || candidate.kind === 'style',
      );
      if (
        installed &&
        getScene() === installed.scene &&
        candidates.length === installed.candidates.length &&
        candidates.every((c, i) => c === installed?.candidates[i])
      )
        return;
      clear();
      const scene = getScene();
      if (!candidates.length || !scene || !scene.isEmpty()) return;
      const capability = scene.forOwner(owner);
      const nodes = candidates.flatMap((candidate) =>
        candidate.kind === 'insert' ? candidate.nodes : [],
      );
      const ids = new Set(nodes.map((node) => node.id));
      installed = { scene, capability, candidates };
      try {
        capability.batch(() => {
          for (const candidate of candidates)
            if (candidate.kind === 'style')
              for (const id of candidate.targetIds)
                capability.overrideNode(id, candidate.preview);
          for (const node of nodes) {
            const ghost = cloneNode(node, 'variant');
            ghost.components.appearance.locked = true;
            if (!node.parentId || !ids.has(node.parentId))
              ghost.components.appearance.opacity *= 0.45;
            capability.addGhost(ghost, ghost.parentId);
          }
        });
      } catch (error) {
        clear();
        throw error;
      }
    },
  };
}

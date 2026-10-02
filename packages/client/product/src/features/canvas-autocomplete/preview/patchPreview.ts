import {
  ATTR_BY_NAME,
  baseNodeFromCrystalNode,
  childrenOf,
  nodeParentKey,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import type { NodeComponents } from '@repo/engine/nodes';
import {
  indexBetween,
  type LocalSceneComponentPatch,
  type LocalSceneSize,
  type LocalSceneView,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import type { ValidCompletion } from '../types';

export const PREVIEW_OWNER: unique symbol = Symbol('canvas-autocomplete');

/** How faint the top of an added subtree is drawn; its children inherit the fade through the group. */
const GHOST_OPACITY = 0.45;

export interface PatchPreview {
  readonly owner: symbol;
  /** The completion currently on the canvas, or null. */
  readonly shown: ValidCompletion | null;
  /** True when the overlay is empty or holds only this preview — every other owner has precedence. */
  isAvailable(): boolean;
  /** Installs the ghosts; false when the overlay belongs to someone else or no scene is live. */
  show(completion: ValidCompletion): boolean;
  clear(): void;
}

/** The engine components a `set` on these attributes lands in, taken from the candidate node in full. */
export function componentPatchFor(
  candidateNode: CrystalNode,
  attrs: readonly string[],
): LocalSceneComponentPatch {
  const converted = baseNodeFromCrystalNode(candidateNode).node;
  const keys = new Set<keyof NodeComponents>();
  for (const attr of attrs) {
    const spec = ATTR_BY_NAME.get(attr);
    if (spec) keys.add(spec.component);
  }
  const patch: Record<string, unknown> = {};
  for (const key of keys) {
    patch[key] = converted.components[key];
  }
  return patch as LocalSceneComponentPatch;
}

const sameSize = (a: LocalSceneSize, b: LocalSceneSize): boolean =>
  a.ghosts === b.ghosts &&
  a.reparents === b.reparents &&
  a.overrides === b.overrides &&
  a.hidden === b.hidden &&
  a.reorders === b.reorders;

/**
 * The fractional sibling key that puts an added node where the candidate document has it:
 * right after its nearest preceding candidate sibling the overlay already shows, else right
 * before its nearest following one, else after every sibling. Neighbours are looked up by id
 * rather than by the op's numeric index, so siblings the window never carried cannot shift it.
 */
function ghostSiblingIndex(
  scene: LocalSceneView,
  doc: CrystalDocument,
  node: CrystalNode,
): string {
  const entries = scene.getEffectiveChildEntries(node.parentId);
  const position = new Map(entries.map((entry, at) => [entry.id, at]));
  const order = childrenOf(doc, nodeParentKey(node));
  const at = order.indexOf(node.id);
  let lo = -1;
  let hi = -1;
  for (let i = at - 1; i >= 0 && at >= 0; i--) {
    const found = position.get(order[i]!);
    if (found !== undefined) {
      lo = found;
      hi = found + 1;
      break;
    }
  }
  for (let i = at + 1; lo < 0 && at >= 0 && i < order.length; i++) {
    const found = position.get(order[i]!);
    if (found !== undefined) {
      lo = found - 1;
      hi = found;
      break;
    }
  }
  if (hi < 0) {
    lo = entries.length - 1;
    hi = entries.length;
  }
  return indexBetween(entries[lo]?.index ?? null, entries[hi]?.index ?? null);
}

function install(
  scene: LocalSceneView,
  capability: OwnedLocalScene,
  completion: ValidCompletion,
): void {
  const added = new Set(completion.addedIds);
  capability.batch(() => {
    for (const op of completion.patch) {
      if (op.op === 'add') {
        // Validation only admits a candidate whose nodes convert without diagnostics.
        const ghost = baseNodeFromCrystalNode(op.node).node;
        ghost.components.appearance.locked = true;
        const topOfAddedSubtree =
          op.node.parentId === null || !added.has(op.node.parentId);
        if (topOfAddedSubtree)
          ghost.components.appearance.opacity *= GHOST_OPACITY;
        // Placement is pre-order, so earlier ghosts are already among the siblings measured here.
        const index = ghostSiblingIndex(
          scene,
          completion.candidateDoc,
          op.node,
        );
        capability.addGhost(ghost, op.node.parentId, index);
      } else if (op.op === 'set' && !added.has(op.id)) {
        const candidate = completion.candidateDoc.nodes.get(op.id);
        if (candidate)
          capability.overrideNode(
            op.id,
            componentPatchFor(candidate, [
              ...Object.keys(op.attrs),
              ...op.unset,
            ]),
          );
      } else if (op.op === 'text' && !added.has(op.id)) {
        const candidate = completion.candidateDoc.nodes.get(op.id);
        if (candidate) {
          const text = baseNodeFromCrystalNode(candidate).node.components.text;
          if (text) capability.overrideNode(op.id, { text });
        }
      }
    }
  });
}

/**
 * Projects a validated completion into the live `LocalScene` as owner-bound ghosts and
 * overrides — never into the committed graph. One owner, which yields to every other one:
 * a drag or a creation preview in flight means there is no room for a suggestion.
 */
export function createPatchPreview(
  getScene: () => LocalSceneView | null,
): PatchPreview {
  let installed: {
    readonly scene: LocalSceneView;
    readonly capability: OwnedLocalScene;
    readonly completion: ValidCompletion;
    /** What the overlay measured with only this preview in it; any difference is someone else. */
    readonly size: LocalSceneSize;
  } | null = null;

  const clear = (): void => {
    const previous = installed;
    installed = null;
    previous?.capability.clear();
  };

  const isAvailable = (): boolean => {
    const scene = getScene();
    if (!scene || scene.isEmpty()) return true;
    return (
      installed !== null &&
      installed.scene === scene &&
      sameSize(scene.size(), installed.size)
    );
  };

  return {
    owner: PREVIEW_OWNER,
    get shown() {
      return installed?.completion ?? null;
    },
    isAvailable,
    show(completion) {
      const scene = getScene();
      // Still on screen exactly as installed: same scene, our state intact, nobody else in it.
      if (
        installed !== null &&
        installed.completion === completion &&
        installed.scene === scene &&
        !installed.capability.isEmpty() &&
        sameSize(scene.size(), installed.size)
      )
        return true;
      clear();
      if (!scene || !scene.isEmpty()) return false;
      const capability = scene.forOwner(PREVIEW_OWNER);
      try {
        install(scene, capability, completion);
      } catch (error) {
        capability.clear();
        throw error;
      }
      installed = { scene, capability, completion, size: scene.size() };
      return true;
    },
    clear,
  };
}

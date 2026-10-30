/**
 * Walk the node being path-edited into the WORLD-space path-edit overlay records
 * the chrome pass consumes (`FlatPathVertex[]`). The collector uses the shared
 * local→world mapper `pathEditVerticesFromAffine`.
 *
 * Vertices are emitted only when
 * `getEditingPathId()` names a node that exists and carries a `path` component.
 * Empty array in every other case.
 *
 * Each vertex's world point is computed through one captured frame's complete
 * effective local-to-world affine, so nested skew, mirroring, and live presence
 * all place the overlay correctly. The wire carries ABSOLUTE world
 * points (anchor + handle ENDPOINTS, not offsets) — render-core just projects.
 */
import {
  pathEditVerticesFromAffine,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import type { FlatPathVertex } from './encodeChrome';

export interface CollectPathEditChromeInputs {
  /** The node currently being path-edited, or null when not editing. */
  editingPathId: string | null;
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
}

/**
 * Build the path-edit overlay's world records, or an empty array when nothing is
 * being path-edited.
 */
export function collectPathEditChrome(
  inputs: CollectPathEditChromeInputs,
): FlatPathVertex[] {
  const { editingPathId, graph, presence, worldTransformCache } = inputs;
  if (!editingPathId) return [];

  const node = graph.getNode(editingPathId);
  if (!node || !hasComponent(node, 'path')) return [];

  const transformFrame = createEffectiveTransformFrame(
    presence.getLocalPresence(),
  );
  const localToWorld = resolveEffectiveWorldAffine(
    graph,
    worldTransformCache,
    editingPathId,
    transformFrame,
  );
  const verts = pathEditVerticesFromAffine(node.components.path, localToWorld);

  return verts.map((v) => ({
    ax: v.anchor.x,
    ay: v.anchor.y,
    inX: v.handleIn?.x ?? 0,
    inY: v.handleIn?.y ?? 0,
    outX: v.handleOut?.x ?? 0,
    outY: v.handleOut?.y ?? 0,
    hasIn: v.handleIn !== null,
    hasOut: v.handleOut !== null,
  }));
}

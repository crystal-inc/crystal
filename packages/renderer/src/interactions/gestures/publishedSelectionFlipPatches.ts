import { WorldTransformCache, type FlipAxis } from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../core/PresenceProvider';
import { selectionScopeBoxes } from '../../rendering/helpers/selectionScopeBoxes';
import { flipSelectionScopes } from './flipSelectionScopes';

export interface PublishedSelectionFlipInput {
  readonly selectedIds: ReadonlySet<string>;
  readonly graph: SceneGraphLike;
  readonly presence: GesturePresence | null;
  readonly axis: FlipAxis;
}

const localPresence = (presence: GesturePresence | null): PresenceProvider => ({
  getLocalPresence: () => presence,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
  setLocalKey: () => {},
  setSharedKey: () => {},
  getKeyedPresences: () => new Map(),
  subscribeKeyed: () => () => {},
});

/**
 * Build all-or-nothing patches for reflecting a selection in the exact boxes
 * published by selection chrome. Renderer owns the cache and box types so a
 * product caller cannot accidentally reproduce or reinterpret that geometry.
 */
export function publishedSelectionFlipPatches(
  input: PublishedSelectionFlipInput,
): Map<string, Partial<TransformComponent>> | null {
  const selectedIds = new Set(input.selectedIds);
  const scopeBoxes = selectionScopeBoxes({
    selectedIds,
    graph: input.graph,
    presence: localPresence(input.presence),
    worldTransformCache: new WorldTransformCache(),
  });

  const coveredIds = new Set<string>();
  for (const { scope } of scopeBoxes) {
    for (const { id } of scope.members) {
      if (!selectedIds.has(id) || coveredIds.has(id)) return null;
      coveredIds.add(id);
    }
  }
  if (coveredIds.size !== selectedIds.size) return null;

  return flipSelectionScopes(scopeBoxes, input.axis);
}

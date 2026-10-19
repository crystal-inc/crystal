import type { CacheSlot } from '@repo/shared';
import type { BaseNode } from '@repo/engine/nodes';
import type { AffineBoxEnvelope } from '@repo/engine/geometry';
import type { SceneGraphLike, ComponentIndexReader } from '@repo/engine/scene';
import type { SharedEngineContext } from './EnginePlugin';
import type { CanvasStateProvider } from '../types';

// Composition-only provenance, one constant descriptor record per provider.
// No scene/selection/member retention; unknown/Proxy providers decline first.
const providerMethods = [
  'getGraph',
  'getSelection',
  'getComponentIndex',
  'getTokenStore',
  'getViewport',
  'getEditingState',
  'getActivePageId',
] as const;
const providers = new WeakMap<object, ReadonlyMap<string, unknown>>();
export function registerCanonicalSelectionProvider(
  provider: CanvasStateProvider,
): void {
  const methods = new Map<string, unknown>();
  for (const name of providerMethods) {
    const descriptor = Object.getOwnPropertyDescriptor(provider, name);
    if (
      !descriptor ||
      !('value' in descriptor) ||
      typeof descriptor.value !== 'function'
    )
      throw new Error(
        'Canonical selection provider requires owned data methods',
      );
    methods.set(name, descriptor.value);
  }
  providers.set(provider, methods);
}
export function isCanonicalSelectionProvider(
  provider: CanvasStateProvider,
): boolean {
  const methods = providers.get(provider);
  if (!methods) return false;
  for (const [name, value] of methods) {
    const descriptor = Object.getOwnPropertyDescriptor(provider, name);
    if (!descriptor || !('value' in descriptor) || descriptor.value !== value)
      return false;
  }
  return true;
}
export interface CanonicalSelectionSpatialFold {
  readonly geometry: {
    envelopeForNode(id: string, node: BaseNode): AffineBoxEnvelope | undefined;
    invalidNode(id: string): void;
  };
  finish(): void;
  abort(): void;
}
export interface CanonicalSelectionFoldOwner {
  beginCanonicalIndexFold?(
    graph: SceneGraphLike,
    page: string,
    components: ComponentIndexReader,
  ): CanonicalSelectionSpatialFold | null;
}
// Same nullable owner bridge as the saved summary reader. A saved reader never
// gains a new strong producer/context edge through this ephemeron.
const owners = new WeakMap<
  SharedEngineContext,
  CacheSlot<CanonicalSelectionFoldOwner | null>
>();
export function connectCanonicalSelectionFold(
  context: SharedEngineContext,
  owner: CacheSlot<CanonicalSelectionFoldOwner | null>,
): () => void {
  owners.set(context, owner);
  return () => {
    if (owners.get(context) === owner) owners.delete(context);
  };
}
export function beginCanonicalSelectionSpatialFold(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  page: string,
  components: ComponentIndexReader,
): CanonicalSelectionSpatialFold | null {
  return (
    owners
      .get(context)
      ?.current?.beginCanonicalIndexFold?.(graph, page, components) ?? null
  );
}

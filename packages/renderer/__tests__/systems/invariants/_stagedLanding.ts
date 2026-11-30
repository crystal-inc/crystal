import * as Y from 'yjs';
import type { SceneChangeSource, SceneGraph } from '@repo/engine/scene';
import { createTestComponentIndex } from '@repo/engine/testing';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import type { DirtyFlags } from '../../../src/types';
import { drain, fixture } from './_fixedFreeGeometryFixture';

/** A geometry fixture whose graph's own writes are authored, with a live component index. */
export function owner(
  seed?: Uint8Array,
  staging?: Parameters<typeof fixture>[2],
) {
  const doc = new Y.Doc();
  doc.clientID = 219;
  const f = fixture(seed ?? Y.encodeStateAsUpdate(doc), undefined, staging);
  doc.destroy();
  // The graph's own writes (its constructor origin) are authored here.
  const components = createTestComponentIndex(f.graph, '');
  Object.assign(f.context.state, {
    getGeometryPublicationPermit: (source: SceneChangeSource) =>
      source.kind === 'local-authored' ? () => true : null,
    getComponentIndex: () => components,
  });
  return f;
}

export function canonical(graph: SceneGraph) {
  return [...graph.getAllNodes()]
    .map(([id, node]) => [id, { ...node.components.transform }] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function effective(f: ReturnType<typeof owner>) {
  return [...effectiveSceneGraph(f.graph, f.local).getAllNodes()]
    .map(([id, node]) => [id, { ...node.components.transform }] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function settle(f: ReturnType<typeof owner>, first: DirtyFlags): void {
  let dirty = first;
  for (let frame = 0; frame < 12 && !dirty.isEmpty; frame += 1) {
    f.system.update(dirty);
    dirty = drain(f.graph);
  }
}

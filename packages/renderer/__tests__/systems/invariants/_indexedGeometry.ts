import {
  getNodeRotatedVisualBounds,
  SpatialIndex,
} from '@repo/engine/geometry';
import { SpatialIndexSystem } from '../../../src/systems/SpatialIndexSystem';
import {
  reconcileInsertionIndex,
  reconcileSpatialIndex,
  settledSceneGraph,
} from '../../../src/systems/SpatialIndexSystem';
import { ALL_SENTINEL } from '../../../src/core/DirtyTracker';
import type { DirtyFlags } from '../../../src/types';
import { allDirty, drain } from './_fixedFreeGeometryFixture';
import { owner } from './_stagedLanding';

const boxes = (index: SpatialIndex) =>
  Object.fromEntries(
    [
      ...(
        index as unknown as {
          items: Map<
            string,
            { minX: number; minY: number; maxX: number; maxY: number }
          >;
        }
      ).items,
    ]
      .map(
        ([id, { minX, minY, maxX, maxY }]) =>
          [id, [minX, minY, maxX, maxY]] as const,
      )
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/** Scene Geometry and the indexes in frame order, as the engine runs them. */
export function indexedGeometry(publishes: boolean) {
  const f = owner();
  if (!publishes)
    Object.assign(f.context.state, {
      getGeometryPublicationPermit: () => null,
    });
  const index = new SpatialIndexSystem();
  const { spatialIndex, insertionIndex } = f.context;
  let written = 0;
  let keptInPlace = 0;
  for (const target of [spatialIndex, insertionIndex])
    for (const method of ['update', 'remove'] as const) {
      const real = target[method].bind(target) as (...a: unknown[]) => unknown;
      Object.assign(target, {
        [method]: (...args: unknown[]) => {
          written += 1;
          return real(...args);
        },
      });
    }
  const frame = (dirty: DirtyFlags) => {
    f.system.update(dirty);
    index.update(dirty);
    keptInPlace += dirty.resizedInPlaceNodes?.size ?? 0;
  };
  index.init(f.context);
  // An overlay write geometry did not hand to its own frame reaches the next one, as
  // the engine's `invalidateLocalSceneChange` does.
  const overlaid = new Set<string>();
  const unsubscribe = f.local.subscribe((change) => {
    if (f.system.refeedsLocalSceneChange(change)) return;
    for (const id of change.affectedIds) overlaid.add(id);
  });
  return {
    graph: f.graph,
    frame,
    allDirty,
    nextDirty: (): DirtyFlags => {
      const dirty = drain(f.graph);
      for (const id of overlaid) {
        dirty.nodes.add(id);
        dirty.nodeTouches.delete(id);
        dirty.transformPositionOnly?.delete(id);
      }
      overlaid.clear();
      return {
        ...dirty,
        isEmpty: dirty.nodes.size === 0,
        resizedInPlaceNodes: new Set(),
      };
    },
    /** Boxes written since the last read of this count. */
    takeWritten: () => {
      const count = written;
      written = 0;
      return count;
    },
    keptInPlace: () => keptInPlace,
    held: () => ({
      spatial: boxes(spatialIndex),
      insertion: boxes(insertionIndex),
    }),
    rebuilt: () => {
      const settled = settledSceneGraph(f.graph, f.local);
      const spatial = new SpatialIndex();
      const insertion = new SpatialIndex();
      const all = new Set([ALL_SENTINEL]);
      reconcileSpatialIndex(settled, spatial, all, (id) =>
        getNodeRotatedVisualBounds(settled, id),
      );
      reconcileInsertionIndex(settled, insertion, all);
      return { spatial: boxes(spatial), insertion: boxes(insertion) };
    },
    close: () => {
      unsubscribe();
      index.destroy();
      f.close();
    },
  };
}

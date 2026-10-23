import {
  readNativeTransformWriteToken,
  matchesNativeTransformWriteToken,
  type NativeTransformWriteToken,
} from '@repo/engine/scene';
import type {
  LocalSceneComponentPatch,
  SceneGraphLike,
} from '@repo/engine/scene';
import type { TransformComponent } from '@repo/engine/nodes';

const FIELDS = ['x', 'y', 'width', 'height'] as const;
type Field = (typeof FIELDS)[number];
type Entry = {
  readonly before: number;
  readonly inheritedToken?: NativeTransformWriteToken;
  after: number;
  token?: NativeTransformWriteToken;
};

/** Sparse inverse for outputs actually admitted by the canonical geometry seam.
 * Kept with the exact creation receipt; never reads or copies private previews. */
export class CreationGeometryHistory {
  private readonly nodes = new Map<string, Map<Field, Entry>>();

  private readonly canonicalOwner: SceneGraphLike;
  private readonly previous?: CreationGeometryHistory;

  constructor(
    canonicalOwner: SceneGraphLike,
    previous?: CreationGeometryHistory,
  ) {
    this.canonicalOwner = canonicalOwner;
    this.previous = previous;
  }

  readonly capture = (
    graph: Pick<SceneGraphLike, 'getNode'>,
    writes: ReadonlyMap<string, LocalSceneComponentPatch>,
  ): void => {
    for (const [id, patch] of writes) {
      const before = graph.getNode(id)?.components.transform;
      if (!before || !patch.transform) continue;
      this.captureTransform(id, before, patch.transform);
    }
  };

  private captureTransform(
    id: string,
    before: TransformComponent,
    next: Partial<TransformComponent>,
  ): void {
    for (const field of FIELDS) {
      const after = next[field];
      if (after === undefined || Object.is(after, before[field])) continue;
      let fields = this.nodes.get(id);
      if (!fields) this.nodes.set(id, (fields = new Map()));
      const existing = fields.get(field);
      if (existing) existing.after = after;
      else {
        const precedingToken = this.previous?.nodes.get(id)?.get(field)?.token;
        const inheritedToken =
          precedingToken !== undefined &&
          matchesNativeTransformWriteToken(
            this.canonicalOwner,
            id,
            field,
            precedingToken,
          )
            ? precedingToken
            : undefined;
        fields.set(field, { before: before[field], inheritedToken, after });
      }
    }
  }

  /** Seal only successful writes on the canonical owner, never a mutation wrapper. */
  complete(graph: SceneGraphLike): void {
    for (const [id, fields] of this.nodes)
      for (const [field, value] of fields)
        value.token = readNativeTransformWriteToken(graph, id, field);
  }

  replace(next: CreationGeometryHistory): void {
    this.nodes.clear();
    this.merge(next);
  }

  merge(next: CreationGeometryHistory): void {
    for (const [id, values] of next.nodes) {
      let fields = this.nodes.get(id);
      if (!fields) this.nodes.set(id, (fields = new Map()));
      for (const [field, value] of values) {
        const previous = fields.get(field);
        if (
          previous &&
          previous.token !== undefined &&
          previous.token === value.inheritedToken
        ) {
          previous.after = value.after;
          previous.token = value.token;
        } else fields.set(field, { ...value });
      }
    }
  }

  revert(graph: SceneGraphLike): void {
    this.restore(graph, true);
  }

  /** Roll back this synchronous, not-yet-accepted amendment's own write plan. */
  rollback(graph: SceneGraphLike, previous: CreationGeometryHistory): void {
    this.restore(graph, false, previous);
  }

  private recertifyRestoredFields(
    graph: SceneGraphLike,
    id: string,
    restored: Partial<TransformComponent>,
  ): void {
    const fields = this.nodes.get(id);
    if (!fields) return;
    const current = graph.getNode(id)?.components.transform;
    if (!current) return;
    for (const field of FIELDS) {
      const entry = fields.get(field);
      if (
        entry &&
        restored[field] !== undefined &&
        Object.is(entry.after, restored[field]) &&
        Object.is(current[field], restored[field])
      )
        entry.token = readNativeTransformWriteToken(graph, id, field);
    }
  }

  private restore(
    graph: SceneGraphLike,
    requireProvenance: boolean,
    previous?: CreationGeometryHistory,
  ): void {
    graph.batchUpdate(() => {
      for (const [id, fields] of this.nodes) {
        const current = graph.getNode(id)?.components.transform;
        if (!current) continue;
        const transform: Partial<TransformComponent> = {};
        for (const [field, value] of fields)
          if (
            Object.is(current[field], value.after) &&
            (!requireProvenance ||
              // The certified write, or a history restoration of exactly it:
              // `HistoryManager` restores a value by writing it again.
              (value.token !== undefined &&
                matchesNativeTransformWriteToken(
                  graph,
                  id,
                  field,
                  value.token,
                )))
          )
            transform[field] = value.before;
        if (Object.keys(transform).length) {
          graph.updateComponent(id, 'transform', transform, {
            preserveFractionalTransform: true,
          });
          previous?.recertifyRestoredFields(graph, id, transform);
        }
      }
    });
  }
}

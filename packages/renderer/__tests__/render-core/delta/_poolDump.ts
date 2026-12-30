import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
} from './_deltaDecodeV2';

export interface PoolShapeDump extends Record<string, unknown> {
  id: number;
  parent: number;
  children: number[];
  visible: boolean;
  instance_variant: number | null;
}

/** The decoded pool as plain JSON, with interned ids. */
export function rawPoolDump(pool: DecodedPoolV2): {
  roots: number[];
  shapes: PoolShapeDump[];
} {
  return JSON.parse(dumpPoolJsonV2(pool)) as {
    roots: number[];
    shapes: PoolShapeDump[];
  };
}

/** Rewrite a pool dump's interned ids to node ids (`0` stays the root), and add
 * the overrides the cross-language dump leaves out. */
export function canonicalDump(
  pool: DecodedPoolV2,
  serializer: Pick<DeltaSerializerV2, 'internedId'>,
  graph: { getAllNodes(): ReadonlyMap<string, unknown> },
): unknown {
  const nodeIdOf = new Map<number, string>([[0, 'root']]);
  for (const id of graph.getAllNodes().keys()) {
    const interned = serializer.internedId(id);
    if (interned !== undefined) nodeIdOf.set(interned, id);
  }
  const name = (id: number | null): string | null =>
    id === null ? null : (nodeIdOf.get(id) ?? `unknown:${id}`);
  const dump = rawPoolDump(pool);
  const shapes = dump.shapes
    .map((shape) => ({
      ...shape,
      id: name(shape.id),
      parent: name(shape.parent),
      children: shape.children.map(name),
      instance_variant: name(shape.instance_variant),
      instance_overrides:
        pool.get(shape.id)?.instanceOverrides?.records.map((record) => ({
          ...record,
          sourceId: name(record.sourceId),
          scope: record.scope.map(name),
          instanceVariant: name(record.instanceVariant),
        })) ?? null,
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return renumberResourceIds({ roots: dump.roots.map(name), shapes });
}

/** Resource ids as the dump and as the decoder name them. */
const RESOURCE_KEYS: Readonly<Record<string, string>> = {
  asset_id: 'asset',
  assetId: 'asset',
  font_id: 'font',
  fontId: 'font',
};

/**
 * Asset and font ids are interned on first sight and never reset, so the two
 * serializers number them in different orders. Renumber both dumps by first
 * appearance in the same (node-id sorted) traversal: equal dumps then mean the
 * same resources referenced in the same places.
 */
function renumberResourceIds(dump: unknown): unknown {
  const numbering = new Map<string, Map<unknown, number>>();
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (value === null || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      const resource = RESOURCE_KEYS[key];
      if (resource !== undefined) {
        let ids = numbering.get(resource);
        if (!ids) numbering.set(resource, (ids = new Map()));
        if (!ids.has(inner)) ids.set(inner, ids.size + 1);
        out[key] = ids.get(inner);
      } else out[key] = visit(inner);
    }
    return out;
  };
  return visit(dump);
}

/** What one whole bulk of `graph` puts in the mirror, canonicalized. */
export function fullBulkDump(graph: SceneGraph): unknown {
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, serializer.serializeBulk());
  const dump = canonicalDump(pool, serializer, graph);
  serializer.dispose();
  return dump;
}

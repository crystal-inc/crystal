import { NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH } from '@repo/engine/serialization';
import {
  canonicalJsonStringify,
  type CanonicalJsonStringBudget,
  type CanonicalJsonValue,
} from '@repo/shared';
import type { CrystalAttrValue, CrystalPatchOp } from '@repo/crystal-format';
import type { ValidCompletion } from '../types';

/**
 * The key compares values, it never admits them — so, as in `@repo/crystal-format`'s own
 * canonical helper, a string may be as long as anything the engine's serialized document could
 * carry (a long text run, a data-URL image `src`), not the 16 384 default of an ordinary field.
 */
const BUDGET: CanonicalJsonStringBudget = {
  maxStringLength: NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH,
};

/**
 * Geometry agrees to the unit; a fraction (opacity, smoothing, a colour channel) to 0.01 —
 * rounding those to the unit would make two disagreeing replies vote together.
 */
const roundNumber = (v: number): number =>
  Math.abs(v) >= 1 ? Math.round(v) : Math.round(v * 100) / 100;

/**
 * Structural identity of a completion's patch. Ids the model invented (`addedIds`) are renamed
 * by order of appearance wherever they occur; numbers inside attribute values are rounded.
 * Throws when the patch holds a value canonical JSON cannot carry (e.g. a non-finite number).
 */
export function canonicalPatchKey(completion: ValidCompletion): string {
  const alias = new Map<string, string>();
  const nameOf = (id: string | null): string | null => {
    if (id === null) return null;
    if (!completion.addedIds.includes(id)) return id;
    if (!alias.has(id)) alias.set(id, `#${alias.size}`);
    return alias.get(id)!;
  };
  const value = (v: CrystalAttrValue): CanonicalJsonValue => {
    if (typeof v === 'number') return roundNumber(v);
    if (Array.isArray(v)) return v.map(value);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, value(x)]),
      );
    }
    return v;
  };
  const attrs = (
    a: Readonly<Record<string, CrystalAttrValue>>,
  ): CanonicalJsonValue =>
    Object.fromEntries(Object.entries(a).map(([k, v]) => [k, value(v)]));
  const ops = completion.patch.map((op: CrystalPatchOp): CanonicalJsonValue => {
    switch (op.op) {
      case 'add':
        return {
          op: 'add',
          id: nameOf(op.node.id),
          parent: nameOf(op.node.parentId),
          type: op.node.type,
          index: op.index,
          attrs: attrs(op.node.attrs),
          text: op.node.text as CanonicalJsonValue,
        };
      case 'set':
        return {
          op: 'set',
          id: nameOf(op.id),
          attrs: attrs(op.attrs),
          unset: [...op.unset].sort(),
        };
      case 'text':
        return {
          op: 'text',
          id: nameOf(op.id),
          doc: op.doc as CanonicalJsonValue,
        };
      case 'move':
        return {
          op: 'move',
          id: nameOf(op.id),
          pageId: op.pageId,
          parent: nameOf(op.parentId),
          index: op.index,
        };
      case 'reorder':
        return {
          op: 'reorder',
          pageId: op.pageId,
          parent: nameOf(op.parentId),
          order: op.order.map(nameOf),
        };
      default:
        return { op: op.op, raw: op as unknown as CanonicalJsonValue };
    }
  });
  return canonicalJsonStringify(ops, BUDGET);
}

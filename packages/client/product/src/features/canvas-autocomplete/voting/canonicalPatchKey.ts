import { canonicalJsonStringify, type CanonicalJsonValue } from '@repo/shared';
import type { CrystalAttrValue, CrystalPatchOp } from '@repo/crystal-format';
import type { ValidCompletion } from '../types';

/** Ids the model invented are renamed by order of appearance; numbers round to the unit. */
export function canonicalPatchKey(completion: ValidCompletion): string {
  const alias = new Map<string, string>();
  const nameOf = (id: string | null): string | null => {
    if (id === null) return null;
    if (!completion.addedIds.includes(id)) return id;
    if (!alias.has(id)) alias.set(id, `#${alias.size}`);
    return alias.get(id)!;
  };
  const value = (v: CrystalAttrValue): CanonicalJsonValue => {
    if (typeof v === 'number') return Math.round(v);
    if (Array.isArray(v)) return v.map(value);
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, value(x)]));
    return v;
  };
  const attrs = (a: Readonly<Record<string, CrystalAttrValue>>): CanonicalJsonValue =>
    Object.fromEntries(Object.entries(a).map(([k, v]) => [k, value(v)]));
  const ops = completion.patch.map((op: CrystalPatchOp): CanonicalJsonValue => {
    switch (op.op) {
      case 'add':
        return { op: 'add', id: nameOf(op.node.id), parent: nameOf(op.node.parentId), type: op.node.type, index: op.index, attrs: attrs(op.node.attrs), text: op.node.text === null ? null : canonicalJsonStringify(op.node.text as CanonicalJsonValue) };
      case 'set':
        return { op: 'set', id: nameOf(op.id), attrs: attrs(op.attrs), unset: [...op.unset].sort() };
      default:
        return { op: op.op, raw: canonicalJsonStringify(op as unknown as CanonicalJsonValue) };
    }
  });
  return canonicalJsonStringify(ops);
}

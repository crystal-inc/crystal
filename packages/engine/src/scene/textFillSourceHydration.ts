import type * as Y from 'yjs';
import type { ValueSource } from '../nodes/types';
import {
  captureTextRange,
  resolveTextRange,
  textRangeIdentity,
  type TextRange,
} from '../nodes/text/textRange';
import {
  bindingTargetKey,
  parseBindingTargetKey,
} from '../tokens/binding/targets';

function mapTextFillSources(
  sources: Readonly<Record<string, ValueSource>>,
  mapRange: (range: TextRange) => TextRange,
): Record<string, ValueSource> {
  const result: Record<string, ValueSource> = {};
  for (const [key, source] of Object.entries(sources)) {
    let target;
    try {
      target = parseBindingTargetKey(key);
    } catch {
      result[key] = source;
      continue;
    }
    const next =
      target.kind === 'fill' && target.range
        ? bindingTargetKey({ ...target, range: mapRange(target.range) })
        : key;
    result[next] = source;
  }
  return result;
}

/** Recreated CRDT text owns fresh endpoints before subsequent editing begins. */
export function reanchorTextFillSources(
  reference: Y.XmlFragment,
  target: Y.XmlFragment,
  sources: Readonly<Record<string, ValueSource>>,
): Record<string, ValueSource> {
  return mapTextFillSources(sources, (range) => ({
    ...captureTextRange(target, resolveTextRange(reference, range)),
    id: textRangeIdentity(range),
  }));
}

/** Portable snapshots retain current positions without transient CRDT identity. */
export function portableTextFillSources(
  reference: Y.XmlFragment,
  sources: Readonly<Record<string, ValueSource>>,
): Record<string, ValueSource> {
  return mapTextFillSources(sources, (range) => ({
    ...resolveTextRange(reference, range),
    id: textRangeIdentity(range),
  }));
}

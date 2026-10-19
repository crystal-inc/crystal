import type * as Y from 'yjs';
import type { ValueSource } from '../nodes/types';
import {
  captureTextColorRange,
  resolveTextColorRange,
  type TextColorRange,
} from '../nodes/text/textColorRange';
import {
  bindingTargetKey,
  parseBindingTargetKey,
} from '../tokens/binding/targets';

function mapTextColorSources(
  sources: Readonly<Record<string, ValueSource>>,
  mapRange: (range: TextColorRange) => TextColorRange,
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
      target.kind === 'text' &&
      (target.field === 'color' || target.field === 'colorOpacity') &&
      target.range
        ? bindingTargetKey({ ...target, range: mapRange(target.range) })
        : key;
    result[next] = source;
  }
  return result;
}

/** Recreated CRDT text owns fresh endpoints before subsequent editing begins. */
export function reanchorTextColorSources(
  reference: Y.XmlFragment,
  target: Y.XmlFragment,
  sources: Readonly<Record<string, ValueSource>>,
): Record<string, ValueSource> {
  return mapTextColorSources(sources, (range) =>
    captureTextColorRange(target, resolveTextColorRange(reference, range)),
  );
}

/** Portable snapshots retain current positions without transient CRDT identity. */
export function portableTextColorSources(
  reference: Y.XmlFragment,
  sources: Readonly<Record<string, ValueSource>>,
): Record<string, ValueSource> {
  return mapTextColorSources(sources, (range) =>
    resolveTextColorRange(reference, range),
  );
}

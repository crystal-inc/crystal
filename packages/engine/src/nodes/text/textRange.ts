import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import { textSchema } from './schema';
import {
  captureTextRelativeRange,
  resolveTextRelativeRange,
  textFragmentToPmJson,
  type TextAbsoluteRange,
} from './textDocFragment';

/**
 * A PM range, optionally anchored to its source CRDT document.
 *
 * Node properties persist only `{ from, to, id }`: the numeric endpoints are
 * the portable fallback and `id` is the range's stable identity. The CRDT
 * endpoints (`anchor`) are an in-memory resolution hint; the scene storage
 * layer keeps them in a per-node anchor table keyed by `id` and restores them
 * on read (`scene/textRangeAnchorStorage.ts`), so no map key or property value
 * embeds CRDT item ids.
 */
export interface TextRange extends TextAbsoluteRange {
  /** Stable range identity. Derived from `anchor` when that is present. */
  readonly id?: string;
  /** JSON-encoded Yjs relative endpoints; numeric endpoints are the portable fallback. */
  readonly anchor?: string;
}

/**
 * The stable id of a captured range. Deterministic, so two captures of the
 * same characters address the same range (one key, merged last-writer-wins)
 * rather than two overlapping ones. After capture it is an opaque token: it
 * is never parsed back into CRDT positions.
 */
export function textRangeId(anchor: string): string {
  return `r${sha256(anchor).slice(0, 24)}`;
}

/** Logical range identity stays stable when source insertions move its endpoints. */
export function textRangeIdentity(range: TextRange): string {
  if (range.id !== undefined) return range.id;
  return range.anchor !== undefined
    ? textRangeId(range.anchor)
    : JSON.stringify([range.from, range.to]);
}

export function subtractTextRange(
  previous: TextAbsoluteRange,
  edited: TextAbsoluteRange,
): readonly TextAbsoluteRange[] {
  return [
    { from: previous.from, to: Math.min(previous.to, edited.from) },
    { from: Math.max(previous.from, edited.to), to: previous.to },
  ].filter((range) => range.to > range.from);
}

export function captureTextRange(
  fragment: Y.XmlFragment,
  range: TextAbsoluteRange,
): TextRange {
  const relative = captureTextRelativeRange(fragment, range);
  return {
    from: range.from,
    to: range.to,
    anchor: JSON.stringify([
      Y.relativePositionToJSON(relative.from),
      Y.relativePositionToJSON(relative.to),
    ]),
  };
}

export function resolveTextRange(
  fragment: Y.XmlFragment,
  range: TextRange,
): TextAbsoluteRange {
  if (range.anchor !== undefined) {
    try {
      const endpoints = JSON.parse(range.anchor);
      const resolved = resolveTextRelativeRange(fragment, {
        from: Y.createRelativePositionFromJSON(endpoints[0]),
        to: Y.createRelativePositionFromJSON(endpoints[1]),
      });
      if (resolved !== null) return resolved;
    } catch {
      // A portable snapshot recreates CRDT ids. Its numeric range remains valid.
    }
  }
  const size = textSchema.nodeFromJSON(textFragmentToPmJson(fragment)).content
    .size;
  const from = Math.max(0, Math.min(range.from, size));
  return { from, to: Math.max(from, Math.min(range.to, size)) };
}

/** Active picker pins never fall back onto unrelated replacement content. */
export function resolvePinnedTextRange(
  fragment: Y.XmlFragment,
  range: TextRange,
): TextAbsoluteRange | null {
  if (range.anchor === undefined) return null;
  try {
    const endpoints = JSON.parse(range.anchor);
    const resolved = resolveTextRelativeRange(fragment, {
      from: Y.createRelativePositionFromJSON(endpoints[0]),
      to: Y.createRelativePositionFromJSON(endpoints[1]),
    });
    return resolved !== null && resolved.to > resolved.from ? resolved : null;
  } catch {
    return null;
  }
}

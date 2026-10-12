import * as Y from 'yjs';
import { cssToRgba, isRGBA, type RGBA } from '@repo/paint';
import { textSchema } from './schema';
import {
  captureTextRelativeRange,
  resolveTextRelativeRange,
  textFragmentToPmJson,
  type TextAbsoluteRange,
} from './textDocFragment';

/** A PM range, optionally anchored to its source CRDT document. */
export interface TextColorRange extends TextAbsoluteRange {
  /** JSON-encoded Yjs relative endpoints; numeric endpoints are the portable fallback. */
  readonly anchor?: string;
}

/** Logical range identity stays stable when source insertions move its endpoints. */
export function textColorRangeIdentity(range: TextColorRange): string {
  return range.anchor ?? JSON.stringify([range.from, range.to]);
}

export function subtractTextColorRange(
  previous: TextAbsoluteRange,
  edited: TextAbsoluteRange,
): readonly TextAbsoluteRange[] {
  return [
    { from: previous.from, to: Math.min(previous.to, edited.from) },
    { from: Math.max(previous.from, edited.to), to: previous.to },
  ].filter((range) => range.to > range.from);
}

export function captureTextColorRange(
  fragment: Y.XmlFragment,
  range: TextAbsoluteRange,
): TextColorRange {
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

export function resolveTextColorRange(
  fragment: Y.XmlFragment,
  range: TextColorRange,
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
export function resolvePinnedTextColorRange(
  fragment: Y.XmlFragment,
  range: TextColorRange,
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

export function readTextRangeOpacity(
  fragment: Y.XmlFragment,
  range?: TextColorRange,
  reference = fragment,
): number | undefined {
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  const addressed =
    range === undefined
      ? { from: 0, to: doc.content.size }
      : resolveTextColorRange(reference, range);
  let opacity: number | undefined;
  let mixed = false;
  doc.nodesBetween(
    Math.min(addressed.from, doc.content.size),
    Math.min(addressed.to, doc.content.size),
    (node) => {
      if (!node.isText) return;
      const authored = node.marks.find(
        (mark) => mark.type.name === 'colorOpacity',
      )?.attrs.value;
      const current =
        typeof authored === 'number' && Number.isFinite(authored)
          ? Math.max(0, Math.min(1, authored))
          : 1;
      if (opacity !== undefined && opacity !== current) mixed = true;
      opacity = current;
    },
  );
  return mixed ? undefined : opacity;
}

/** Read one uniform color without depending on authored CSS spelling. */
export function readTextRangeColor(
  fragment: Y.XmlFragment,
  range?: TextColorRange,
  reference = fragment,
): RGBA | undefined {
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  const resolved =
    range === undefined
      ? { from: 0, to: doc.content.size }
      : resolveTextColorRange(reference, range);
  let color: RGBA | undefined;
  let mixed = false;
  doc.nodesBetween(
    Math.min(resolved.from, doc.content.size),
    Math.min(resolved.to, doc.content.size),
    (node) => {
      if (!node.isText) return;
      const authored = node.marks.find((mark) => mark.type.name === 'color')
        ?.attrs.value;
      const current =
        typeof authored === 'string'
          ? cssToRgba(authored)
          : isRGBA(authored)
            ? authored
            : { r: 0, g: 0, b: 0, a: 1 };
      if (current === undefined) {
        mixed = true;
        return;
      }
      if (color !== undefined && !colorsEqual(color, current)) mixed = true;
      color = current;
    },
  );
  return mixed ? undefined : color;
}

export function colorsEqual(left: RGBA, right: RGBA): boolean {
  return (['r', 'g', 'b', 'a'] as const).every(
    (channel) =>
      Math.round(left[channel] * 255) === Math.round(right[channel] * 255),
  );
}

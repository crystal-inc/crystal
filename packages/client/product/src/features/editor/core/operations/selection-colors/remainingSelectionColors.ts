import {
  captureTextRange,
  resolvePinnedTextRange,
  textFragmentToPmJson,
  textSchema,
  type TextAbsoluteRange,
} from '@repo/engine/nodes';
import {
  resolveSceneTarget,
  sceneTargetKey,
  textRangeReferenceForTarget,
} from '@repo/engine/scene';
import {
  selectionColorOccurrenceMatches,
  type SelectionColor,
  type SelectionColorOccurrence,
  type SelectionColorScope,
} from './collectSelectionColors';

/** Keep an open row's membership separate even when adjacent text runs merge. */
export function remainingSelectionColors(input: {
  readonly scope: Pick<SelectionColorScope, 'pageId' | 'graph' | 'components'>;
  readonly colors: readonly SelectionColor[];
  readonly pinned: SelectionColor;
}): readonly SelectionColor[] {
  const pinnedRanges = new Map<string, TextAbsoluteRange[]>();
  for (const occurrence of input.pinned.occurrences) {
    if (occurrence.kind !== 'text') continue;
    const resolved = resolveSceneTarget({
      ...input.scope,
      target: occurrence.target,
    });
    const fragment = resolved
      ? textRangeReferenceForTarget(resolved)
      : undefined;
    if (!fragment) continue;
    const range =
      occurrence.range.anchor === undefined
        ? occurrence.range
        : resolvePinnedTextRange(fragment, occurrence.range);
    if (!range) continue;
    const key = JSON.stringify([
      sceneTargetKey(occurrence.target),
      occurrence.itemId,
    ]);
    pinnedRanges.set(key, [...(pinnedRanges.get(key) ?? []), range]);
  }
  return input.colors.flatMap((entry) => {
    const occurrences = entry.occurrences.flatMap<SelectionColorOccurrence>(
      (occurrence) => {
        if (occurrence.kind === 'collection')
          return input.pinned.occurrences.some((pinned) =>
            selectionColorOccurrenceMatches(pinned, occurrence),
          )
            ? []
            : [occurrence];
        const exclusions = pinnedRanges.get(
          JSON.stringify([
            sceneTargetKey(occurrence.target),
            occurrence.itemId,
          ]),
        );
        if (!exclusions?.length) return [occurrence];
        let ranges: TextAbsoluteRange[] = [occurrence.displayedRange];
        for (const excluded of exclusions) {
          ranges = ranges.flatMap((range) => {
            if (excluded.to <= range.from || excluded.from >= range.to)
              return [range];
            return [
              ...(range.from < excluded.from
                ? [{ from: range.from, to: excluded.from }]
                : []),
              ...(range.to > excluded.to
                ? [{ from: excluded.to, to: range.to }]
                : []),
            ];
          });
        }
        const resolved = resolveSceneTarget({
          ...input.scope,
          target: occurrence.target,
        });
        const source = resolved
          ? textRangeReferenceForTarget(resolved)
          : undefined;
        const sourceText = source
          ? textSchema.nodeFromJSON(textFragmentToPmJson(source)).textContent
          : null;
        return ranges.map((displayedRange) => {
          const range =
            source && sourceText === occurrence.textContentAtCapture
              ? captureTextRange(source, displayedRange)
              : displayedRange;
          return {
            ...occurrence,
            displayedRange,
            range,
            paintBinding: { ...occurrence.paintBinding, range },
            opacityBinding: { ...occurrence.opacityBinding, range },
          };
        });
      },
    );
    return occurrences.length
      ? [
          {
            ...entry,
            key:
              entry.key === input.pinned.key
                ? `${entry.key}:remaining`
                : entry.key,
            occurrences,
          },
        ]
      : [];
  });
}

import {
  FLEX_LAYOUT_CONTRACT,
  MAX_FLEX_MAGNITUDE,
  type AuthoredFlexState,
  type CanonicalFlexResult,
  type CanonicalFlexItemState,
  type FlexDiagnostic,
  type FlexGeometry,
} from './types';
import { resolveCurrentLayoutBoxValues } from './resolveCurrentLayoutBox';

export const MAX_FLEX_DIAGNOSTICS = 32;
export const MAX_FLEX_ITEMS = 10_000;
const MAX_PROVENANCE_TEXT = 256;

// Canonical outputs are deeply readonly. These finite default values hold no
// authored rows and cannot couple item/call lifetimes through mutation.
const EMPTY_AXIS_BOUNDS = Object.freeze({ min: undefined, max: undefined });
const EMPTY_ITEM_BOUNDS = Object.freeze({
  horizontal: EMPTY_AXIS_BOUNDS,
  vertical: EMPTY_AXIS_BOUNDS,
});
const FIXED_ITEM_SIZING = Object.freeze({
  horizontal: 'fixed' as const,
  vertical: 'fixed' as const,
});
const ZERO_ITEM_INSETS = Object.freeze({ horizontal: 0, vertical: 0 });

function canonicalAxisBounds(min: number | undefined, max: number | undefined) {
  return min === undefined && max === undefined
    ? EMPTY_AXIS_BOUNDS
    : { min, max };
}

function canonicalItemBounds(
  horizontal: Readonly<{ min: number | undefined; max: number | undefined }>,
  vertical: Readonly<{ min: number | undefined; max: number | undefined }>,
): CanonicalFlexItemState['bounds'] {
  return horizontal === EMPTY_AXIS_BOUNDS && vertical === EMPTY_AXIS_BOUNDS
    ? EMPTY_ITEM_BOUNDS
    : { horizontal, vertical };
}

function canonicalItemSizing(
  horizontal: CanonicalFlexItemState['sizing']['horizontal'],
  vertical: CanonicalFlexItemState['sizing']['vertical'],
): CanonicalFlexItemState['sizing'] {
  return horizontal === 'fixed' && vertical === 'fixed'
    ? FIXED_ITEM_SIZING
    : { horizontal, vertical };
}

function canonicalItemInsets(horizontal: number, vertical: number) {
  return horizontal === 0 && vertical === 0
    ? ZERO_ITEM_INSETS
    : { horizontal, vertical };
}

export function canonicalizeFlexState(
  authored: AuthoredFlexState,
): CanonicalFlexResult {
  const diagnostics: FlexDiagnostic[] = [];
  let truncatedDiagnosticCount = 0;
  // Valid items need no indexed diagnostic strings. This index belongs to
  // the snapshotted item walk only; container diagnostics keep their paths.
  let itemIndex: number | undefined;
  const diagnose = (diagnostic: FlexDiagnostic): void => {
    if (diagnostics.length < MAX_FLEX_DIAGNOSTICS)
      diagnostics.push(
        itemIndex === undefined
          ? diagnostic
          : { ...diagnostic, path: `items[${itemIndex}].${diagnostic.path}` },
      );
    else truncatedDiagnosticCount += 1;
  };
  const finite = (value: number, path: string, nonNegative = false): number => {
    if (!Number.isFinite(value) || (nonNegative && value < 0)) {
      diagnose({ code: 'invalid-value', path });
      return 0;
    }
    if (Math.abs(value) > MAX_FLEX_MAGNITUDE) {
      diagnose({ code: 'invalid-value', path });
      return nonNegative
        ? MAX_FLEX_MAGNITUDE
        : Math.sign(value) * MAX_FLEX_MAGNITUDE;
    }
    return Object.is(value, -0) ? 0 : value;
  };
  const member = <Value extends string>(
    value: Value,
    allowed: readonly Value[],
    fallback: Value,
    path: string,
  ): Value => {
    if (allowed.includes(value)) return value;
    diagnose({ code: 'invalid-value', path });
    return fallback;
  };
  const geometry = (value: FlexGeometry, path: string): FlexGeometry => {
    const x = finite(value.x, `${path}.x`);
    const y = finite(value.y, `${path}.y`);
    const width = finite(value.width, `${path}.width`, true);
    const height = finite(value.height, `${path}.height`, true);
    const rotation =
      value.rotation === undefined
        ? undefined
        : finite(value.rotation, `${path}.rotation`);
    const skew =
      value.skew === undefined ? undefined : finite(value.skew, `${path}.skew`);
    const flipHorizontal =
      value.flipHorizontal === undefined
        ? undefined
        : boolean(value.flipHorizontal, `${path}.flipHorizontal`, false);
    // Present fields normalize to defined scalars, even if their second read changes.
    // Build the common five/six-field shape without per-field spread objects.
    if (rotation !== undefined && skew === undefined)
      return flipHorizontal === undefined
        ? { x, y, width, height, rotation }
        : { x, y, width, height, rotation, flipHorizontal };
    return {
      x,
      y,
      width,
      height,
      ...(rotation === undefined ? {} : { rotation }),
      ...(skew === undefined ? {} : { skew }),
      ...(flipHorizontal === undefined ? {} : { flipHorizontal }),
    };
  };

  const text = (value: string, path: string, fallback: string): string => {
    if (value.length > 0 && value.length <= MAX_PROVENANCE_TEXT) return value;
    diagnose({ code: 'invalid-value', path });
    return value.length === 0 ? fallback : value.slice(0, MAX_PROVENANCE_TEXT);
  };
  const bound = (value: number | undefined, path: string) =>
    value === undefined ? undefined : finite(value, path, true);
  const boolean = (
    value: boolean,
    path: string,
    fallback: boolean,
  ): boolean => {
    if (typeof value === 'boolean') return value;
    diagnose({ code: 'invalid-value', path });
    return fallback;
  };

  const seen = new Set<string>();
  if (authored.items.length > MAX_FLEX_ITEMS) {
    diagnose({ code: 'invalid-value', path: 'items.length' });
  }
  const items: CanonicalFlexItemState[] = [];
  authored.items.slice(0, MAX_FLEX_ITEMS).forEach((item, index) => {
    itemIndex = index;
    const id = text(item.id, 'id', `item-${index}`);
    if (seen.has(id)) {
      diagnose({ code: 'duplicate-item', path: 'id' });
      return;
    }
    seen.add(id);
    items.push({
      id,
      sizing: canonicalItemSizing(
        member(
          item.sizing.horizontal,
          FLEX_LAYOUT_CONTRACT.itemSizing,
          'fixed',
          'sizing.horizontal',
        ),
        member(
          item.sizing.vertical,
          FLEX_LAYOUT_CONTRACT.itemSizing,
          'fixed',
          'sizing.vertical',
        ),
      ),
      participation: member(
        item.participation,
        FLEX_LAYOUT_CONTRACT.participation,
        'flow',
        'participation',
      ),
      geometry: geometry(item.geometry, 'geometry'),
      ...(item.wrapBasis === undefined
        ? {}
        : { wrapBasis: finite(item.wrapBasis, 'wrapBasis', true) }),
      bounds: canonicalItemBounds(
        canonicalAxisBounds(
          bound(item.bounds?.horizontal.min, 'bounds.horizontal.min'),
          bound(item.bounds?.horizontal.max, 'bounds.horizontal.max'),
        ),
        canonicalAxisBounds(
          bound(item.bounds?.vertical.min, 'bounds.vertical.min'),
          bound(item.bounds?.vertical.max, 'bounds.vertical.max'),
        ),
      ),
      nonContentInsets: canonicalItemInsets(
        finite(
          item.nonContentInsets?.horizontal ?? 0,
          'nonContentInsets.horizontal',
        ),
        finite(
          item.nonContentInsets?.vertical ?? 0,
          'nonContentInsets.vertical',
        ),
      ),
      ...(item.baselineOffset === undefined
        ? {}
        : {
            baselineOffset: finite(item.baselineOffset, 'baselineOffset', true),
          }),
    });
  });
  itemIndex = undefined;

  const padding = {
    top: finite(authored.container.padding.top, 'container.padding.top'),
    right: finite(authored.container.padding.right, 'container.padding.right'),
    bottom: finite(
      authored.container.padding.bottom,
      'container.padding.bottom',
    ),
    left: finite(authored.container.padding.left, 'container.padding.left'),
  };
  const strokesIncludedInLayout = boolean(
    authored.container.strokesIncludedInLayout,
    'container.strokesIncludedInLayout',
    true,
  );
  const authoredLayoutStroke = {
    top: finite(
      authored.container.layoutStroke?.top ?? 0,
      'container.layoutStroke.top',
      true,
    ),
    right: finite(
      authored.container.layoutStroke?.right ?? 0,
      'container.layoutStroke.right',
      true,
    ),
    bottom: finite(
      authored.container.layoutStroke?.bottom ?? 0,
      'container.layoutStroke.bottom',
      true,
    ),
    left: finite(
      authored.container.layoutStroke?.left ?? 0,
      'container.layoutStroke.left',
      true,
    ),
  };
  const layoutBox = resolveCurrentLayoutBoxValues(
    padding,
    authoredLayoutStroke,
    strokesIncludedInLayout,
  );
  const direction = member(
    authored.container.direction,
    FLEX_LAYOUT_CONTRACT.directions,
    'horizontal',
    'container.direction',
  );
  const authoredHorizontalAlignment = member(
    authored.container.alignment.horizontal,
    FLEX_LAYOUT_CONTRACT.alignments,
    'start',
    'container.alignment.horizontal',
  );
  const authoredVerticalAlignment = member(
    authored.container.alignment.vertical,
    FLEX_LAYOUT_CONTRACT.alignments,
    'start',
    'container.alignment.vertical',
  );

  const wrapTrackSizing = authored.container.wrapTrackSizing;
  if (wrapTrackSizing !== undefined && wrapTrackSizing !== 'equal')
    diagnose({ code: 'invalid-value', path: 'container.wrapTrackSizing' });
  const state = {
    container: {
      mode: member(
        authored.container.mode,
        FLEX_LAYOUT_CONTRACT.modes,
        'flex',
        'container.mode',
      ),
      direction,
      sizing: {
        horizontal: member(
          authored.container.sizing.horizontal,
          FLEX_LAYOUT_CONTRACT.containerSizing,
          'fixed',
          'container.sizing.horizontal',
        ),
        vertical: member(
          authored.container.sizing.vertical,
          FLEX_LAYOUT_CONTRACT.containerSizing,
          'fixed',
          'container.sizing.vertical',
        ),
      },
      alignment: {
        horizontal:
          authoredHorizontalAlignment === 'baseline'
            ? 'center'
            : authoredHorizontalAlignment,
        vertical:
          direction === 'vertical' && authoredVerticalAlignment === 'baseline'
            ? 'center'
            : authoredVerticalAlignment,
      },
      distribution: {
        mode: member(
          authored.container.distribution.mode,
          FLEX_LAYOUT_CONTRACT.distributions,
          'packed',
          'container.distribution.mode',
        ),
        gap: finite(
          authored.container.distribution.gap,
          'container.distribution.gap',
        ),
      },
      wrap:
        direction === 'horizontal'
          ? boolean(authored.container.wrap, 'container.wrap', false)
          : false,
      ...(wrapTrackSizing === 'equal' ? { wrapTrackSizing } : {}),
      counterAxis: {
        mode: member(
          authored.container.counterAxis.mode,
          FLEX_LAYOUT_CONTRACT.counterAxisModes,
          'auto',
          'container.counterAxis.mode',
        ),
        ...(authored.container.counterAxis.gap === undefined
          ? {}
          : {
              gap: finite(
                authored.container.counterAxis.gap,
                'container.counterAxis.gap',
              ),
            }),
      },
      stacking: member(
        authored.container.stacking,
        FLEX_LAYOUT_CONTRACT.stacking,
        'last-on-top',
        'container.stacking',
      ),
      padding,
      strokesIncludedInLayout,
      layoutStroke: layoutBox.layoutStroke,
      layoutBox,
      bounds: {
        horizontal: {
          min: bound(
            authored.container.bounds?.horizontal.min,
            'container.bounds.horizontal.min',
          ),
          max: bound(
            authored.container.bounds?.horizontal.max,
            'container.bounds.horizontal.max',
          ),
        },
        vertical: {
          min: bound(
            authored.container.bounds?.vertical.min,
            'container.bounds.vertical.min',
          ),
          max: bound(
            authored.container.bounds?.vertical.max,
            'container.bounds.vertical.max',
          ),
        },
      },
      geometry: geometry(authored.container.geometry, 'container.geometry'),
    },
    items,
    provenance: {
      surface: text(
        String(authored.provenance.surface),
        'provenance.surface',
        'unknown',
      ),
      revision: text(
        String(authored.provenance.revision),
        'provenance.revision',
        'unknown',
      ),
    },
  };

  return {
    state,
    diagnostics,
    truncatedDiagnosticCount,
  };
}

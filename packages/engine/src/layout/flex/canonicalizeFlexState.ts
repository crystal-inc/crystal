import {
  FLEX_LAYOUT_CONTRACT,
  MAX_FLEX_MAGNITUDE,
  type AuthoredFlexState,
  type CanonicalFlexResult,
  type FlexDiagnostic,
  type FlexGeometry,
} from './types';
import { resolveCurrentLayoutBoxValues } from './resolveCurrentLayoutBox';

export const MAX_FLEX_DIAGNOSTICS = 32;
export const MAX_FLEX_ITEMS = 10_000;
const MAX_PROVENANCE_TEXT = 256;

export function canonicalizeFlexState(
  authored: AuthoredFlexState,
): CanonicalFlexResult {
  const diagnostics: FlexDiagnostic[] = [];
  let truncatedDiagnosticCount = 0;
  const diagnose = (diagnostic: FlexDiagnostic): void => {
    if (diagnostics.length < MAX_FLEX_DIAGNOSTICS) diagnostics.push(diagnostic);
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
  const geometry = (value: FlexGeometry, path: string) => ({
    x: finite(value.x, `${path}.x`),
    y: finite(value.y, `${path}.y`),
    width: finite(value.width, `${path}.width`, true),
    height: finite(value.height, `${path}.height`, true),
    ...(value.rotation === undefined
      ? {}
      : { rotation: finite(value.rotation, `${path}.rotation`) }),
    ...(value.skew === undefined
      ? {}
      : { skew: finite(value.skew, `${path}.skew`) }),
    ...(value.flipHorizontal === undefined
      ? {}
      : {
          flipHorizontal: boolean(
            value.flipHorizontal,
            `${path}.flipHorizontal`,
            false,
          ),
        }),
  });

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
  const items = authored.items
    .slice(0, MAX_FLEX_ITEMS)
    .flatMap((item, index) => {
      const id = text(item.id, `items[${index}].id`, `item-${index}`);
      if (seen.has(id)) {
        diagnose({ code: 'duplicate-item', path: `items[${index}].id` });
        return [];
      }
      seen.add(id);
      return [
        {
          id,
          sizing: {
            horizontal: member(
              item.sizing.horizontal,
              FLEX_LAYOUT_CONTRACT.itemSizing,
              'fixed',
              `items[${index}].sizing.horizontal`,
            ),
            vertical: member(
              item.sizing.vertical,
              FLEX_LAYOUT_CONTRACT.itemSizing,
              'fixed',
              `items[${index}].sizing.vertical`,
            ),
          },
          participation: member(
            item.participation,
            FLEX_LAYOUT_CONTRACT.participation,
            'flow',
            `items[${index}].participation`,
          ),
          geometry: geometry(item.geometry, `items[${index}].geometry`),
          ...(item.wrapBasis === undefined
            ? {}
            : {
                wrapBasis: finite(
                  item.wrapBasis,
                  `items[${index}].wrapBasis`,
                  true,
                ),
              }),
          bounds: {
            horizontal: {
              min: bound(
                item.bounds?.horizontal.min,
                `items[${index}].bounds.horizontal.min`,
              ),
              max: bound(
                item.bounds?.horizontal.max,
                `items[${index}].bounds.horizontal.max`,
              ),
            },
            vertical: {
              min: bound(
                item.bounds?.vertical.min,
                `items[${index}].bounds.vertical.min`,
              ),
              max: bound(
                item.bounds?.vertical.max,
                `items[${index}].bounds.vertical.max`,
              ),
            },
          },
          nonContentInsets: {
            horizontal: finite(
              item.nonContentInsets?.horizontal ?? 0,
              `items[${index}].nonContentInsets.horizontal`,
            ),
            vertical: finite(
              item.nonContentInsets?.vertical ?? 0,
              `items[${index}].nonContentInsets.vertical`,
            ),
          },
          layoutStrokeInsets: {
            horizontal: finite(
              item.layoutStrokeInsets?.horizontal ?? 0,
              `items[${index}].layoutStrokeInsets.horizontal`,
              true,
            ),
            vertical: finite(
              item.layoutStrokeInsets?.vertical ?? 0,
              `items[${index}].layoutStrokeInsets.vertical`,
              true,
            ),
          },
          ...(item.baselineOffset === undefined
            ? {}
            : {
                baselineOffset: finite(
                  item.baselineOffset,
                  `items[${index}].baselineOffset`,
                  true,
                ),
              }),
        },
      ];
    });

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

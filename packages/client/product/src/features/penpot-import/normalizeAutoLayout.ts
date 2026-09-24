import {
  DEFAULT_FLEX_LAYOUT,
  MAX_FLEX_MAGNITUDE,
  type FlexAlignment,
  type FlexDistribution,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import { SOURCE_IMPORT_LIMITS } from '@repo/engine/import';
import {
  cloneNode,
  getAutoLayoutConfig,
  type BaseNode,
  type ValueSource,
} from '@repo/engine/nodes';
import { bindingTargetKey } from '@repo/engine/tokens';

const MAX_DIAGNOSTICS = 128;

export type PenpotDirection =
  | 'row'
  | 'row-reverse'
  | 'column'
  | 'column-reverse';
export type PenpotSizing = 'fix' | 'auto' | 'fill';
export type PenpotAlignment = 'start' | 'center' | 'end' | 'stretch';
export type PenpotDistribution =
  | PenpotAlignment
  | 'between'
  | 'around'
  | 'evenly';
export type PenpotAlignSelf = PenpotAlignment | 'auto';

export interface PenpotBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type PenpotNumber =
  | number
  | {
      readonly kind: 'binding';
      readonly source: string;
      readonly resolvedValue?: unknown;
    }
  | { readonly kind: 'expression'; readonly source: string };

export interface PenpotAutoLayoutSource {
  readonly bounds?: PenpotBounds;
  readonly direction: PenpotDirection;
  readonly wrap: 'nowrap' | 'wrap';
  readonly justifyContent: PenpotDistribution;
  readonly alignItems: PenpotAlignment;
  readonly alignContent: PenpotDistribution;
  readonly horizontalSizing: PenpotSizing;
  readonly verticalSizing: PenpotSizing;
  readonly padding: {
    readonly top: PenpotNumber;
    readonly right: PenpotNumber;
    readonly bottom: PenpotNumber;
    readonly left: PenpotNumber;
  };
  readonly gap: {
    readonly row: PenpotNumber;
    readonly column: PenpotNumber;
  };
}

export interface PenpotChildSource {
  readonly node: BaseNode;
  readonly bounds?: PenpotBounds;
  readonly horizontalSizing: PenpotSizing;
  readonly verticalSizing: PenpotSizing;
  readonly alignSelf: PenpotAlignSelf;
  readonly absolute: boolean;
  readonly hidden: boolean;
  readonly horizontalGrow?: PenpotNumber;
  readonly verticalGrow?: PenpotNumber;
  readonly minWidth?: PenpotNumber;
  readonly maxWidth?: PenpotNumber;
  readonly minHeight?: PenpotNumber;
  readonly maxHeight?: PenpotNumber;
  readonly margin: {
    readonly top: PenpotNumber;
    readonly right: PenpotNumber;
    readonly bottom: PenpotNumber;
    readonly left: PenpotNumber;
  };
}

export interface PenpotNormalizationDiagnostic {
  readonly code:
    | 'invalid-number'
    | 'invalid-expression'
    | 'unresolved-binding'
    | 'invalid-order'
    | 'resource-limit'
    | 'missing-dependency'
    | 'missing-bounds'
    | 'unsupported-value'
    | 'lossy-normalization';
  readonly field: string;
  readonly strategy: 'reject' | 'wait' | 'snapshot' | 'canonicalize';
  readonly reason: string;
}

export interface NormalizedPenpotAutoLayout {
  readonly status: 'normalized';
  readonly container: BaseNode;
  readonly children: readonly BaseNode[];
  /** Physical source sizing retained until parent-facing settlement. */
  readonly containerSizing: {
    readonly horizontal: PenpotSizing;
    readonly vertical: PenpotSizing;
  };
  readonly diagnostics: readonly PenpotNormalizationDiagnostic[];
  readonly truncatedDiagnostics: number;
}

export interface IncompletePenpotAutoLayoutNormalization {
  readonly status: 'pending' | 'rejected';
  readonly diagnostics: readonly PenpotNormalizationDiagnostic[];
  readonly truncatedDiagnostics: number;
}

export type PenpotAutoLayoutNormalization =
  | NormalizedPenpotAutoLayout
  | IncompletePenpotAutoLayoutNormalization;

export type PenpotAutoLayoutNormalizationInput =
  | {
      readonly kind: 'penpot-source';
      readonly container: BaseNode;
      readonly source: PenpotAutoLayoutSource;
      /** Source insertion order, independent from transport/map iteration order. */
      readonly order: readonly string[];
      readonly children: readonly PenpotChildSource[];
    }
  | {
      readonly kind: 'current-authored';
      readonly normalized: NormalizedPenpotAutoLayout;
    };

interface DiagnosticCollector {
  readonly diagnostics: PenpotNormalizationDiagnostic[];
  truncated: number;
}

interface ParsedNumber {
  readonly value: number | null;
  readonly binding?: ValueSource;
}

function canonicalNumber(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function pushDiagnostic(
  collector: DiagnosticCollector,
  diagnostic: PenpotNormalizationDiagnostic,
): void {
  if (collector.diagnostics.length < MAX_DIAGNOSTICS) {
    collector.diagnostics.push(diagnostic);
  } else {
    collector.truncated += 1;
  }
}

function invalid(
  collector: DiagnosticCollector,
  code: PenpotNormalizationDiagnostic['code'],
  field: string,
  reason: string,
): void {
  pushDiagnostic(collector, { code, field, strategy: 'reject', reason });
}

function lossy(
  collector: DiagnosticCollector,
  field: string,
  reason: string,
): void {
  pushDiagnostic(collector, {
    code: 'lossy-normalization',
    field,
    strategy: 'snapshot',
    reason,
  });
}

function canonicalized(
  collector: DiagnosticCollector,
  field: string,
  reason: string,
): void {
  pushDiagnostic(collector, {
    code: 'lossy-normalization',
    field,
    strategy: 'canonicalize',
    reason,
  });
}

function parseNumber(
  raw: PenpotNumber,
  field: string,
  collector: DiagnosticCollector,
): ParsedNumber {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || Math.abs(raw) > MAX_FLEX_MAGNITUDE) {
      invalid(
        collector,
        'invalid-number',
        field,
        'expected a finite persistable number',
      );
      return { value: null };
    }
    return { value: canonicalNumber(raw) };
  }
  if (raw.kind === 'expression') {
    invalid(
      collector,
      'invalid-expression',
      field,
      `expression ${JSON.stringify(raw.source)} did not resolve to a number`,
    );
    return { value: null };
  }
  if (
    typeof raw.resolvedValue !== 'number' ||
    !Number.isFinite(raw.resolvedValue) ||
    Math.abs(raw.resolvedValue) > MAX_FLEX_MAGNITUDE
  ) {
    invalid(
      collector,
      'unresolved-binding',
      field,
      `binding ${JSON.stringify(raw.source)} has no finite numeric value`,
    );
    return { value: null };
  }
  return {
    value: canonicalNumber(raw.resolvedValue),
    binding: { source: raw.source },
  };
}

function parseOptionalNumber(
  raw: PenpotNumber | undefined,
  field: string,
  collector: DiagnosticCollector,
): ParsedNumber | undefined {
  return raw === undefined ? undefined : parseNumber(raw, field, collector);
}

function validateBounds(
  bounds: PenpotBounds | undefined,
  field: string,
  collector: DiagnosticCollector,
): 'valid' | 'missing' | 'invalid' {
  if (bounds === undefined) {
    pushDiagnostic(collector, {
      code: 'missing-bounds',
      field,
      strategy: 'wait',
      reason: 'complete source bounds are required before canonicalization',
    });
    return 'missing';
  }
  let state: 'valid' | 'missing' | 'invalid' = 'valid';
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    const value = bounds[key] as unknown;
    if (value === undefined) {
      pushDiagnostic(collector, {
        code: 'missing-bounds',
        field: `${field}.${key}`,
        strategy: 'wait',
        reason: 'complete source bounds are required before canonicalization',
      });
      if (state === 'valid') state = 'missing';
    } else if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      Math.abs(value) > MAX_FLEX_MAGNITUDE ||
      ((key === 'width' || key === 'height') && value < 0)
    ) {
      invalid(
        collector,
        'invalid-number',
        `${field}.${key}`,
        'expected finite bounds with non-negative dimensions',
      );
      state = 'invalid';
    }
  }
  return state;
}

function cloneWithBounds(node: BaseNode, bounds: PenpotBounds): BaseNode {
  const clone = cloneNode(node, 'variant');
  clone.components.transform = {
    ...clone.components.transform,
    x: canonicalNumber(bounds.x),
    y: canonicalNumber(bounds.y),
    width: canonicalNumber(bounds.width),
    height: canonicalNumber(bounds.height),
    rotation: canonicalNumber(clone.components.transform.rotation),
    ...(clone.components.transform.skew === undefined
      ? {}
      : { skew: canonicalNumber(clone.components.transform.skew) }),
  };
  return clone;
}

function setBinding(
  node: BaseNode,
  key: string,
  binding: ValueSource | undefined,
): void {
  if (!binding) return;
  node.components.valueSources = {
    sources: {
      ...(node.components.valueSources?.sources ?? {}),
      [key]: binding,
    },
  };
}

function clearBindings(node: BaseNode, keys: readonly string[]): void {
  const current = node.components.valueSources?.sources;
  if (!current) return;
  const next = { ...current };
  for (const key of keys) delete next[key];
  if (Object.keys(next).length === 0) {
    delete node.components.valueSources;
  } else {
    node.components.valueSources = { sources: next };
  }
}

const BINDING_KEYS = {
  gap: bindingTargetKey({ kind: 'layout', field: 'gap' }),
  counterAxisSpacing: bindingTargetKey({
    kind: 'layout',
    field: 'counterAxisSpacing',
  }),
  paddingTop: bindingTargetKey({ kind: 'layout', field: 'paddingTop' }),
  paddingRight: bindingTargetKey({ kind: 'layout', field: 'paddingRight' }),
  paddingBottom: bindingTargetKey({ kind: 'layout', field: 'paddingBottom' }),
  paddingLeft: bindingTargetKey({ kind: 'layout', field: 'paddingLeft' }),
  minWidth: bindingTargetKey({ kind: 'transform', field: 'minWidth' }),
  maxWidth: bindingTargetKey({ kind: 'transform', field: 'maxWidth' }),
  minHeight: bindingTargetKey({ kind: 'transform', field: 'minHeight' }),
  maxHeight: bindingTargetKey({ kind: 'transform', field: 'maxHeight' }),
} as const;

function containerSizing(value: PenpotSizing): 'fixed' | 'hug' {
  return value === 'auto' ? 'hug' : 'fixed';
}

function childSizing(value: PenpotSizing): 'fixed' | 'hug' | 'fill' {
  return value === 'fix' ? 'fixed' : value === 'auto' ? 'hug' : 'fill';
}

function crossAlignment(value: PenpotAlignment): FlexAlignment {
  return value === 'center' ? 'center' : value === 'end' ? 'end' : 'start';
}

function primaryAlignment(
  value: PenpotDistribution,
): FlexAlignment | FlexDistribution | null {
  switch (value) {
    case 'start':
      return 'start';
    case 'center':
      return 'center';
    case 'end':
      return 'end';
    case 'between':
      return 'between';
    case 'around':
      return 'around';
    case 'evenly':
      return 'evenly';
    case 'stretch':
      return null;
  }
}

function validateOrder(
  order: readonly string[],
  children: readonly PenpotChildSource[],
  collector: DiagnosticCollector,
): boolean {
  const childIds = children.map((entry) => entry.node.id);
  const expected = new Set(childIds);
  const actual = new Set(order);
  const valid =
    expected.size === childIds.length &&
    actual.size === order.length &&
    order.length === childIds.length &&
    order.every((id) => expected.has(id));
  if (!valid) {
    invalid(
      collector,
      'invalid-order',
      'children.order',
      'order must name every unique child identity exactly once',
    );
  }
  return valid;
}

function validateEnum(
  value: string,
  allowed: readonly string[],
  field: string,
  collector: DiagnosticCollector,
): void {
  if (!allowed.includes(value)) {
    invalid(
      collector,
      'unsupported-value',
      field,
      `unsupported Penpot value ${JSON.stringify(value)}`,
    );
  }
}

function validateSourceVocabulary(
  source: PenpotAutoLayoutSource,
  children: readonly PenpotChildSource[],
  collector: DiagnosticCollector,
): void {
  validateEnum(
    source.direction,
    ['row', 'row-reverse', 'column', 'column-reverse'],
    'layout.direction',
    collector,
  );
  validateEnum(source.wrap, ['nowrap', 'wrap'], 'layout.wrap', collector);
  validateEnum(
    source.justifyContent,
    ['start', 'center', 'end', 'stretch', 'between', 'around', 'evenly'],
    'layout.justifyContent',
    collector,
  );
  validateEnum(
    source.alignItems,
    ['start', 'center', 'end', 'stretch'],
    'layout.alignItems',
    collector,
  );
  validateEnum(
    source.alignContent,
    ['start', 'center', 'end', 'stretch', 'between', 'around', 'evenly'],
    'layout.alignContent',
    collector,
  );
  validateEnum(
    source.horizontalSizing,
    ['fix', 'auto', 'fill'],
    'layout.horizontalSizing',
    collector,
  );
  validateEnum(
    source.verticalSizing,
    ['fix', 'auto', 'fill'],
    'layout.verticalSizing',
    collector,
  );
  for (const entry of children) {
    const prefix = `children[${entry.node.id}]`;
    validateEnum(
      entry.horizontalSizing,
      ['fix', 'auto', 'fill'],
      `${prefix}.horizontalSizing`,
      collector,
    );
    validateEnum(
      entry.verticalSizing,
      ['fix', 'auto', 'fill'],
      `${prefix}.verticalSizing`,
      collector,
    );
    validateEnum(
      entry.alignSelf,
      ['auto', 'start', 'center', 'end', 'stretch'],
      `${prefix}.alignSelf`,
      collector,
    );
  }
}

function rejected(
  collector: DiagnosticCollector,
): IncompletePenpotAutoLayoutNormalization {
  return {
    status: 'rejected',
    diagnostics: collector.diagnostics,
    truncatedDiagnostics: collector.truncated,
  };
}

/**
 * One-way Penpot boundary adapter. It copies source nodes into current authored
 * state and never runs Penpot geometry at runtime. Incomplete or invalid input
 * returns no nodes, so a partial load cannot accidentally author zero geometry.
 */
export function normalizePenpotAutoLayout(
  input: PenpotAutoLayoutNormalizationInput,
): PenpotAutoLayoutNormalization {
  if (input.kind === 'current-authored') {
    return {
      ...input.normalized,
      diagnostics: [],
      truncatedDiagnostics: 0,
    };
  }

  const { container, source, children, order } = input;
  const collector: DiagnosticCollector = { diagnostics: [], truncated: 0 };
  if (
    children.length >= SOURCE_IMPORT_LIMITS.maxNodesPerPage ||
    order.length >= SOURCE_IMPORT_LIMITS.maxNodesPerPage
  ) {
    invalid(
      collector,
      'resource-limit',
      'children',
      `Penpot layout accepts at most ${SOURCE_IMPORT_LIMITS.maxNodesPerPage} direct children`,
    );
    return rejected(collector);
  }
  validateOrder(order, children, collector);
  validateSourceVocabulary(source, children, collector);

  const containerBoundsState = validateBounds(
    source.bounds,
    'container.bounds',
    collector,
  );
  const childBoundsStates = new Map<string, 'valid' | 'missing' | 'invalid'>();
  for (const entry of children) {
    childBoundsStates.set(
      entry.node.id,
      validateBounds(
        entry.bounds,
        `children[${entry.node.id}].bounds`,
        collector,
      ),
    );
  }

  const padding = {
    top: parseNumber(source.padding.top, 'layout.padding.top', collector),
    right: parseNumber(source.padding.right, 'layout.padding.right', collector),
    bottom: parseNumber(
      source.padding.bottom,
      'layout.padding.bottom',
      collector,
    ),
    left: parseNumber(source.padding.left, 'layout.padding.left', collector),
  };
  const gaps = {
    row: parseNumber(source.gap.row, 'layout.gap.row', collector),
    column: parseNumber(source.gap.column, 'layout.gap.column', collector),
  };

  const parsedChildren = children.map((entry) => {
    const prefix = `children[${entry.node.id}]`;
    return {
      entry,
      horizontalGrow: parseOptionalNumber(
        entry.horizontalGrow,
        `${prefix}.horizontalGrow`,
        collector,
      ),
      verticalGrow: parseOptionalNumber(
        entry.verticalGrow,
        `${prefix}.verticalGrow`,
        collector,
      ),
      minWidth: parseOptionalNumber(
        entry.minWidth,
        `${prefix}.minWidth`,
        collector,
      ),
      maxWidth: parseOptionalNumber(
        entry.maxWidth,
        `${prefix}.maxWidth`,
        collector,
      ),
      minHeight: parseOptionalNumber(
        entry.minHeight,
        `${prefix}.minHeight`,
        collector,
      ),
      maxHeight: parseOptionalNumber(
        entry.maxHeight,
        `${prefix}.maxHeight`,
        collector,
      ),
      margin: {
        top: parseNumber(entry.margin.top, `${prefix}.margin.top`, collector),
        right: parseNumber(
          entry.margin.right,
          `${prefix}.margin.right`,
          collector,
        ),
        bottom: parseNumber(
          entry.margin.bottom,
          `${prefix}.margin.bottom`,
          collector,
        ),
        left: parseNumber(
          entry.margin.left,
          `${prefix}.margin.left`,
          collector,
        ),
      },
    };
  });

  for (const parsed of parsedChildren) {
    const id = parsed.entry.node.id;
    for (const [field, value] of [
      ['minWidth', parsed.minWidth?.value],
      ['maxWidth', parsed.maxWidth?.value],
      ['minHeight', parsed.minHeight?.value],
      ['maxHeight', parsed.maxHeight?.value],
    ] as const) {
      if (value !== undefined && value !== null && value < 0) {
        invalid(
          collector,
          'invalid-number',
          `children[${id}].${field}`,
          'size bounds must be non-negative',
        );
      }
    }
    for (const [minField, min, maxField, max] of [
      ['minWidth', parsed.minWidth?.value, 'maxWidth', parsed.maxWidth?.value],
      [
        'minHeight',
        parsed.minHeight?.value,
        'maxHeight',
        parsed.maxHeight?.value,
      ],
    ] as const) {
      if (
        min !== undefined &&
        min !== null &&
        max !== undefined &&
        max !== null &&
        min > max
      ) {
        invalid(
          collector,
          'invalid-number',
          `children[${id}].${maxField}`,
          `${maxField} must not be smaller than ${minField}`,
        );
      }
    }
  }

  if (
    collector.diagnostics.some((entry) => entry.strategy === 'reject') ||
    containerBoundsState === 'invalid' ||
    [...childBoundsStates.values()].some((state) => state === 'invalid')
  ) {
    return rejected(collector);
  }
  if (
    containerBoundsState === 'missing' ||
    [...childBoundsStates.values()].some((state) => state === 'missing')
  ) {
    return {
      status: 'pending',
      diagnostics: collector.diagnostics,
      truncatedDiagnostics: collector.truncated,
    };
  }

  const horizontal =
    source.direction === 'row' || source.direction === 'row-reverse';
  const reverse =
    source.direction === 'row-reverse' || source.direction === 'column-reverse';
  const orderedIds = reverse ? [...order].reverse() : [...order];
  const parsedById = new Map(
    parsedChildren.map((entry) => [entry.entry.node.id, entry]),
  );
  let retainSnapshot = false;

  let primaryAxisAlign = primaryAlignment(source.justifyContent);
  if (primaryAxisAlign === null) {
    lossy(
      collector,
      'layout.justifyContent',
      'Penpot stretch distribution has no current equivalent',
    );
    primaryAxisAlign = 'start';
    retainSnapshot = true;
  }

  let crossAxisAlign = crossAlignment(source.alignItems);
  // Hidden children are absent from this layout pass, but their authored
  // align-self still has to survive a future visibility toggle. Include them
  // in the lift/degradation decision so no dormant per-child value disappears.
  const flow = parsedChildren.filter(({ entry }) => !entry.absolute);
  const positionalAlignments = flow
    .map(({ entry }) => entry.alignSelf)
    .filter((value) => value !== 'auto' && value !== 'stretch');
  const effectivePositionals = flow
    .filter(({ entry }) => entry.alignSelf !== 'stretch')
    .map(({ entry }) =>
      entry.alignSelf === 'auto' ? source.alignItems : entry.alignSelf,
    )
    .filter(
      (value): value is 'start' | 'center' | 'end' => value !== 'stretch',
    );
  if (
    positionalAlignments.length > 0 &&
    new Set(effectivePositionals).size === 1
  ) {
    crossAxisAlign = crossAlignment(effectivePositionals[0]!);
  } else if (new Set(effectivePositionals).size > 1) {
    lossy(
      collector,
      'children.alignSelf',
      'mixed positional align-self values were retained as snapshot geometry',
    );
    retainSnapshot = true;
  }

  const wrap = horizontal && source.wrap === 'wrap';
  if (!horizontal && source.wrap === 'wrap') {
    lossy(
      collector,
      'layout.wrap',
      'current Flex supports wrapping only for rows',
    );
    retainSnapshot = true;
  }

  let counterAxisMode: FlexLayout['counterAxis']['mode'] = 'auto';
  if (source.alignContent === 'between') {
    counterAxisMode = 'space-between';
  } else if (source.alignContent !== 'start') {
    if (source.wrap === 'wrap') {
      lossy(
        collector,
        'layout.alignContent',
        `Penpot ${source.alignContent} align-content has no current equivalent`,
      );
      retainSnapshot = true;
    } else {
      canonicalized(
        collector,
        'layout.alignContent',
        `dormant Penpot ${source.alignContent} align-content has no current equivalent`,
      );
    }
  }

  const distribution: FlexDistribution =
    primaryAxisAlign === 'between' ||
    primaryAxisAlign === 'around' ||
    primaryAxisAlign === 'evenly'
      ? primaryAxisAlign
      : 'packed';
  const mainAlignment: FlexAlignment =
    primaryAxisAlign === 'start' ||
    primaryAxisAlign === 'center' ||
    primaryAxisAlign === 'end'
      ? primaryAxisAlign
      : 'start';
  const layout: FlexLayout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: horizontal ? 'horizontal' : 'vertical',
    alignment: horizontal
      ? { horizontal: mainAlignment, vertical: crossAxisAlign }
      : { horizontal: crossAxisAlign, vertical: mainAlignment },
    distribution: {
      mode: distribution,
      gap: (horizontal ? gaps.column : gaps.row).value!,
    },
    padding: {
      top: padding.top.value!,
      right: padding.right.value!,
      bottom: padding.bottom.value!,
      left: padding.left.value!,
    },
    sizing: {
      horizontal: containerSizing(source.horizontalSizing),
      vertical: containerSizing(source.verticalSizing),
    },
    wrap,
    counterAxis: {
      mode: counterAxisMode,
      gap: (horizontal ? gaps.row : gaps.column).value!,
    },
    // Penpot's Flex solver measures transformed selection bounds (`selrect`)
    // and keeps stroke expansion in the paint-only `extrect`. Preserve that
    // geometry contract instead of inheriting Crystal's current creation
    // default, which includes material Inside strokes in layout.
    strokesIncludedInLayout: false,
  };

  const normalizedChildren = orderedIds.map((id) => {
    const parsed = parsedById.get(id)!;
    const { entry } = parsed;
    const clone = cloneWithBounds(entry.node, entry.bounds!);
    clone.parentId = container.id;
    let horizontalSizing = childSizing(entry.horizontalSizing);
    let verticalSizing = childSizing(entry.verticalSizing);
    for (const [axis, grow] of [
      ['horizontal', parsed.horizontalGrow],
      ['vertical', parsed.verticalGrow],
    ] as const) {
      if (!grow) continue;
      if (grow.value! < 0) {
        invalid(
          collector,
          'invalid-number',
          `children[${id}].${axis}Grow`,
          'grow must be zero or positive',
        );
      } else {
        if (axis === 'horizontal') {
          horizontalSizing = grow.value === 0 ? 'fixed' : 'fill';
        } else {
          verticalSizing = grow.value === 0 ? 'fixed' : 'fill';
        }
        if (grow.value !== 0 && grow.value !== 1) {
          pushDiagnostic(collector, {
            code: 'lossy-normalization',
            field: `children[${id}].${axis}Grow`,
            strategy: 'canonicalize',
            reason: `weight ${grow.value} became current equal Fill`,
          });
        }
        if (grow.binding) {
          canonicalized(
            collector,
            `children[${id}].${axis}Grow`,
            `bound grow ${JSON.stringify(grow.binding.source)} became its resolved current sizing because weighted grow bindings have no current target`,
          );
        }
      }
    }
    if (
      entry.alignSelf === 'stretch' ||
      (entry.alignSelf === 'auto' && source.alignItems === 'stretch')
    ) {
      if (horizontal) verticalSizing = 'fill';
      else horizontalSizing = 'fill';
    }

    const patch: FlexItemLayout = {
      sizing: { horizontal: horizontalSizing, vertical: verticalSizing },
      participation: entry.absolute ? 'absolute' : 'flow',
      bounds: {
        horizontal: {
          ...(parsed.minWidth?.value == null
            ? {}
            : { min: parsed.minWidth.value }),
          ...(parsed.maxWidth?.value == null
            ? {}
            : { max: parsed.maxWidth.value }),
        },
        vertical: {
          ...(parsed.minHeight?.value == null
            ? {}
            : { min: parsed.minHeight.value }),
          ...(parsed.maxHeight?.value == null
            ? {}
            : { max: parsed.maxHeight.value }),
        },
      },
    };
    clone.components.layoutChild = patch;
    clone.components.appearance = {
      ...clone.components.appearance,
      visible: !entry.hidden,
    };

    clearBindings(clone, [
      BINDING_KEYS.minWidth,
      BINDING_KEYS.maxWidth,
      BINDING_KEYS.minHeight,
      BINDING_KEYS.maxHeight,
    ]);
    setBinding(clone, BINDING_KEYS.minWidth, parsed.minWidth?.binding);
    setBinding(clone, BINDING_KEYS.maxWidth, parsed.maxWidth?.binding);
    setBinding(clone, BINDING_KEYS.minHeight, parsed.minHeight?.binding);
    setBinding(clone, BINDING_KEYS.maxHeight, parsed.maxHeight?.binding);

    for (const [side, margin] of Object.entries(parsed.margin) as Array<
      [keyof typeof parsed.margin, ParsedNumber]
    >) {
      if (margin.value !== 0) {
        lossy(
          collector,
          `children[${id}].margin.${side}`,
          `margin ${margin.value}${margin.binding ? ` bound to ${JSON.stringify(margin.binding.source)}` : ''} was retained as snapshot geometry`,
        );
        retainSnapshot = true;
      } else if (margin.binding) {
        canonicalized(
          collector,
          `children[${id}].margin.${side}`,
          `bound zero margin ${JSON.stringify(margin.binding.source)} has no current target`,
        );
      }
    }
    return clone;
  });

  if (collector.diagnostics.some((entry) => entry.strategy === 'reject')) {
    return rejected(collector);
  }

  const normalizedContainer = cloneWithBounds(container, source.bounds!);
  if (retainSnapshot) {
    layout.sizing = { horizontal: 'fixed', vertical: 'fixed' };
    layout.wrap = false;
    for (const childNode of normalizedChildren) {
      if (childNode.components.layoutChild?.participation !== 'absolute') {
        childNode.components.layoutChild = {
          ...childNode.components.layoutChild!,
          participation: 'absolute',
        };
      }
    }
  }
  const currentFlowChildren = normalizedChildren.filter(
    (childNode) =>
      getAutoLayoutConfig(childNode).participates &&
      childNode.components.appearance.visible &&
      childNode.components.layoutChild?.participation !== 'absolute',
  );
  const mainAxis = horizontal ? 'horizontal' : 'vertical';
  const crossAxis = horizontal ? 'vertical' : 'horizontal';
  const mainSourceField = horizontal
    ? 'layout.horizontalSizing'
    : 'layout.verticalSizing';
  const crossSourceField = horizontal
    ? 'layout.verticalSizing'
    : 'layout.horizontalSizing';
  if (layout.wrap) {
    for (const childNode of normalizedChildren) {
      const item = childNode.components.layoutChild!;
      if (item.sizing[crossAxis] !== 'fill') continue;
      childNode.components.layoutChild = {
        ...item,
        sizing: { ...item.sizing, [crossAxis]: 'fixed' },
      };
      canonicalized(
        collector,
        `children[${childNode.id}].${crossAxis === 'horizontal' ? 'horizontalSizing' : 'verticalSizing'}`,
        'wrapped cross-axis Fill became Fixed to preserve snapshot geometry on the current solver',
      );
    }
  }
  if (
    layout.sizing[mainAxis] === 'hug' &&
    currentFlowChildren.some(
      (childNode) =>
        childNode.components.layoutChild?.sizing[mainAxis] === 'fill',
    )
  ) {
    layout.sizing = { ...layout.sizing, [mainAxis]: 'fixed' };
    canonicalized(
      collector,
      mainSourceField,
      'Hug with a main-axis Fill child became Fixed to preserve imported snapshot geometry on the current solver',
    );
  }
  if (
    layout.sizing[crossAxis] === 'hug' &&
    currentFlowChildren.length > 0 &&
    currentFlowChildren.every(
      (childNode) =>
        childNode.components.layoutChild?.sizing[crossAxis] === 'fill',
    )
  ) {
    layout.sizing = { ...layout.sizing, [crossAxis]: 'fixed' };
    canonicalized(
      collector,
      crossSourceField,
      'Hug with only cross-axis Fill children became Fixed to preserve imported snapshot geometry on the current solver',
    );
  }
  if (
    layout.sizing[mainAxis] === 'hug' &&
    currentFlowChildren.length > 0 &&
    layout.distribution.mode !== 'packed'
  ) {
    layout.sizing = { ...layout.sizing, [mainAxis]: 'fixed' };
    canonicalized(
      collector,
      mainSourceField,
      'Hug with automatic distribution and flow content became Fixed to preserve imported snapshot geometry on the current solver',
    );
  }
  normalizedContainer.components.children = {
    ...normalizedContainer.components.children,
    flexLayout: layout,
  };
  clearBindings(normalizedContainer, [
    BINDING_KEYS.gap,
    BINDING_KEYS.counterAxisSpacing,
    BINDING_KEYS.paddingTop,
    BINDING_KEYS.paddingRight,
    BINDING_KEYS.paddingBottom,
    BINDING_KEYS.paddingLeft,
  ]);
  setBinding(
    normalizedContainer,
    BINDING_KEYS.gap,
    (horizontal ? gaps.column : gaps.row).binding,
  );
  setBinding(normalizedContainer, BINDING_KEYS.paddingTop, padding.top.binding);
  setBinding(
    normalizedContainer,
    BINDING_KEYS.paddingRight,
    padding.right.binding,
  );
  setBinding(
    normalizedContainer,
    BINDING_KEYS.paddingBottom,
    padding.bottom.binding,
  );
  setBinding(
    normalizedContainer,
    BINDING_KEYS.paddingLeft,
    padding.left.binding,
  );
  setBinding(
    normalizedContainer,
    BINDING_KEYS.counterAxisSpacing,
    (horizontal ? gaps.row : gaps.column).binding,
  );

  return {
    status: 'normalized',
    container: normalizedContainer,
    children: normalizedChildren,
    containerSizing: {
      horizontal: source.horizontalSizing,
      vertical: source.verticalSizing,
    },
    diagnostics: collector.diagnostics,
    truncatedDiagnostics: collector.truncated,
  };
}

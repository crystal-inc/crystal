function values<const Value extends readonly string[]>(
  ...entries: Value
): Readonly<Value> {
  return entries;
}

export const MAX_FLEX_MAGNITUDE = 1_000_000_000;

/** Runtime vocabulary shared by authoring canonicalization and persistence. */
export const FLEX_LAYOUT_CONTRACT = {
  modes: values('flex'),
  directions: values('horizontal', 'vertical'),
  containerSizing: values('fixed', 'hug'),
  itemSizing: values('fixed', 'hug', 'fill'),
  alignments: values('start', 'center', 'end', 'baseline'),
  distributions: values('packed', 'between', 'around', 'evenly'),
  counterAxisModes: values('auto', 'space-between'),
  stacking: values('last-on-top', 'first-on-top'),
  wrapTrackSizing: values('equal'),
  participation: values('flow', 'absolute', 'excluded-hidden'),
  keys: {
    layout: values(
      'mode',
      'direction',
      'sizing',
      'alignment',
      'distribution',
      'wrap',
      'counterAxis',
      'stacking',
      'padding',
      'strokesIncludedInLayout',
    ),
    optionalLayout: values('wrapTrackSizing'),
    axes: values('horizontal', 'vertical'),
    distribution: values('mode', 'gap'),
    counterAxis: values('mode', 'gap'),
    padding: values('top', 'right', 'bottom', 'left'),
  },
} as const;

export type FlexLayoutMode = (typeof FLEX_LAYOUT_CONTRACT.modes)[number];
export type FlexDirection = (typeof FLEX_LAYOUT_CONTRACT.directions)[number];
export type FlexContainerSizing =
  (typeof FLEX_LAYOUT_CONTRACT.containerSizing)[number];
export type FlexItemSizing = (typeof FLEX_LAYOUT_CONTRACT.itemSizing)[number];
export type FlexAlignment = (typeof FLEX_LAYOUT_CONTRACT.alignments)[number];
export type FlexDistribution =
  (typeof FLEX_LAYOUT_CONTRACT.distributions)[number];
export type FlexCounterAxisMode =
  (typeof FLEX_LAYOUT_CONTRACT.counterAxisModes)[number];
export type FlexParticipation =
  (typeof FLEX_LAYOUT_CONTRACT.participation)[number];
export type FlexStacking = (typeof FLEX_LAYOUT_CONTRACT.stacking)[number];

export interface PhysicalSizing<Value> {
  horizontal: Value;
  vertical: Value;
}

export interface PhysicalAlignment {
  horizontal: FlexAlignment;
  vertical: FlexAlignment;
}

export interface FlexGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Local border-box transform, reserved as one AABB in parent axes. */
  rotation?: number;
  skew?: number;
  flipHorizontal?: boolean;
}

/** The transformed border-box AABB used only for flow measurement/placement. */
export interface FlexFlowReservation {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FlexSizeBounds {
  min?: number;
  max?: number;
}

/** Persisted current per-child contract. All authored sizing and bounds stay
 * on physical axes; the solver derives primary/cross axes from its parent. */
export interface FlexItemLayout {
  sizing: PhysicalSizing<FlexItemSizing>;
  participation: 'flow' | 'absolute';
  bounds: PhysicalSizing<FlexSizeBounds>;
  /** Preferred untransformed width for wrapped Fill line membership. */
  wrapBasis?: number;
}

export interface FlexSideInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CurrentLayoutBox {
  readonly padding: Readonly<FlexSideInsets>;
  readonly layoutStroke: Readonly<FlexSideInsets>;
  readonly contentInsets: Readonly<FlexSideInsets>;
  readonly hardMinimum: Readonly<{ width: number; height: number }>;
}

/** Persisted current container contract. Item state is decoded from each child. */
export interface FlexLayout {
  mode: FlexLayoutMode;
  direction: FlexDirection;
  sizing: PhysicalSizing<FlexContainerSizing>;
  alignment: PhysicalAlignment;
  distribution: { mode: FlexDistribution; gap: number };
  wrap: boolean;
  /** Equal outer-width tracks across wrapped rows; missing retains per-line Fill. */
  wrapTrackSizing?: 'equal';
  /** Missing gap is the authored linked state and resolves from item gap. */
  counterAxis: { mode: FlexCounterAxisMode; gap?: number };
  stacking: FlexStacking;
  padding: FlexSideInsets;
  /** Only materially present Inside strokes participate when this is enabled. */
  strokesIncludedInLayout: boolean;
}

export interface AuthoredFlexItemState {
  id: string;
  sizing: PhysicalSizing<FlexItemSizing>;
  participation: FlexParticipation;
  geometry: FlexGeometry;
  /** Outer-size limits authored on the item. */
  bounds?: PhysicalSizing<FlexSizeBounds>;
  /** Source width independent of the last derived Fill allocation. */
  wrapBasis?: number;
  /** Padding excluded from the Fill content area. */
  nonContentInsets?: PhysicalSizing<number>;
  /**
   * Participating Inside stroke, painted within the item's box: part of its
   * hard minimum, never of the Fill content share.
   */
  layoutStrokeInsets?: PhysicalSizing<number>;
  /** First-line baseline from the item's top edge; absent uses a synthetic baseline. */
  baselineOffset?: number;
}

/**
 * Provenance belongs to decoding, not layout semantics. Solvers receive it for
 * diagnostics only and never route behavior by source surface or revision.
 */
export interface FlexSourceProvenance {
  surface: string;
  revision: string;
}

export interface AuthoredFlexState {
  container: FlexLayout & {
    geometry: FlexGeometry;
    bounds?: PhysicalSizing<FlexSizeBounds>;
    layoutStroke?: FlexSideInsets;
  };
  items: readonly AuthoredFlexItemState[];
  provenance: FlexSourceProvenance;
}

export interface CanonicalFlexItemState {
  readonly id: string;
  readonly sizing: Readonly<PhysicalSizing<FlexItemSizing>>;
  readonly participation: FlexParticipation;
  readonly geometry: Readonly<FlexGeometry>;
  readonly bounds: Readonly<PhysicalSizing<Readonly<FlexSizeBounds>>>;
  readonly nonContentInsets: Readonly<PhysicalSizing<number>>;
  readonly layoutStrokeInsets: Readonly<PhysicalSizing<number>>;
  readonly wrapBasis?: number;
  readonly baselineOffset?: number;
}

export interface CanonicalFlexState {
  readonly container: Readonly<
    Omit<FlexLayout, 'wrap' | 'counterAxis' | 'stacking'> & {
      readonly wrap: boolean;
      readonly counterAxis: Readonly<{
        mode: FlexCounterAxisMode;
        gap?: number;
      }>;
      readonly stacking: FlexStacking;
      readonly sizing: Readonly<PhysicalSizing<FlexContainerSizing>>;
      readonly alignment: Readonly<PhysicalAlignment>;
      readonly distribution: Readonly<FlexLayout['distribution']>;
      readonly padding: Readonly<FlexLayout['padding']>;
      readonly layoutStroke: Readonly<FlexSideInsets>;
      readonly layoutBox: CurrentLayoutBox;
      readonly bounds: Readonly<PhysicalSizing<Readonly<FlexSizeBounds>>>;
      readonly geometry: Readonly<FlexGeometry>;
    }
  >;
  readonly items: readonly CanonicalFlexItemState[];
  readonly provenance: Readonly<FlexSourceProvenance>;
}

export interface FlexDiagnostic {
  readonly code: 'invalid-value' | 'duplicate-item';
  readonly path: string;
}

export interface CanonicalFlexResult {
  readonly state: CanonicalFlexState;
  readonly diagnostics: readonly FlexDiagnostic[];
  readonly truncatedDiagnosticCount: number;
}

export interface FlexLayoutResolution {
  readonly container: Readonly<FlexGeometry>;
  readonly items: ReadonlyMap<string, Readonly<FlexGeometry>>;
  readonly diagnostics: readonly FlexSolverDiagnostic[];
  readonly stats: {
    readonly lines: readonly {
      readonly itemCount: number;
      readonly flexibleItemCount: number;
      readonly allocationPasses: number;
    }[];
  };
}

export interface FlexSolverDiagnostic {
  readonly code:
    | 'invalid-canonical-state'
    | 'numeric-overflow'
    | 'unsupported-configuration';
  readonly path: string;
}

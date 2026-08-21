/**
 * What a Figma value MEANS — the decision tables, written once.
 *
 * Two converters in this repository answer that question, and until CRY-168 they
 * answered it twice and disagreed. This module holds the answer; they hold their
 * own adapters.
 *
 * **Why the tables and not the functions.** The two converters have different
 * contracts on both ends and are not two implementations of one function:
 *
 * | | this SDK's figma adapter | Crystal's `.fig` importer |
 * | --- | --- | --- |
 * | input | `Paint` etc. from the **Plugin API** | the **`.fig` file format** (kiwi) |
 * | output | the neutral IR | Crystal's own paint model |
 * | failure | throws a typed `Unavailable` | collects warnings |
 *
 * Forcing one to call the other buys an adapter that costs more than the
 * duplication it removes. What they genuinely share is the MAPPING — which blend
 * mode means which, how a scale mode becomes a fit, how a gradient transform is
 * read — and that is where the drift lived, so that is what lives here.
 *
 * **Deliberately dependency-free.** No `/// <reference types="@figma/plugin-typings" />`
 * and no `@repo/*` import. One of the two consumers has neither available, and a
 * table that only one of them can import is not a shared table. Every value below
 * is a plain string.
 *
 * **Never silently absent.** A Figma spelling one side handles and the other does
 * not is written down as such (`neutral: false`, plus a note saying who reads it),
 * rather than being left out. A missing row is silence; a row that says "the
 * neutral vocabulary has no word for this" is a declaration a reader can check.
 */

import type { BlendMode as NeutralBlendMode } from '../blendMode';
import type { ConstraintValue } from '../constraints';
import type {
  FlexChildSizing,
  FlexCrossAxisAlign,
  FlexLayoutMode,
  FlexPrimaryAxisAlign,
} from '../flexLayout';
import type { ImageFit, ImageScaleMode } from '../image';
import type { LayoutGridAlignment, LayoutGridPattern } from '../layoutGrid';
import type { GradientTransform } from '../paint';
import type { Stroke, StrokeCap } from '../stroke';

/** Neutral stroke alignment, named so the table can key on it. */
export type StrokeAlign = NonNullable<Stroke['align']>;

/**
 * One reading of one Figma value.
 *
 * The table is keyed BY the canonical reading rather than by the Figma spelling,
 * which is what makes it total: a `Record` over the canonical union cannot omit a
 * value without a compile error, so "we forgot one" is not a state this file can
 * be in. The read direction is the derived one (see {@link figmaReader}).
 */
export interface FigmaReading {
  /**
   * The spelling Figma uses, and the one we write BACK for this value. Exactly
   * one per canonical value, by construction — the key IS the value.
   *
   * `null` is the MIRROR of {@link neutral} `false`: the canonical vocabulary
   * has this value and Figma has no spelling for it, so it can never be written
   * and never be read. `space-around` is the case that made the field — the
   * neutral flex model carries it, Figma's `primaryAxisAlignItems` has no such
   * member, and the refusal used to live only inside a `switch` in the figma
   * backend where nothing could look it up. A `null` here is a declaration; the
   * absent row it replaces was silence.
   */
  readonly figma: string | null;
  /**
   * Further Figma spellings that READ as this value but are never written for it.
   * A many-to-one read: `PASS_THROUGH` reads as `normal`, Figma's connector arrow
   * caps read as `butt`. Writing one back would be a different value, so they are
   * kept apart from {@link figma} rather than folded into it.
   */
  readonly alsoRead?: readonly string[];
  /**
   * True when this SDK's NEUTRAL vocabulary carries the value.
   *
   * `false` does not mean "unsupported everywhere" — it means this SDK has no word
   * for it, and the note says who does. Crystal's engine models `linear-dodge` and
   * `linear-burn` first-class; the neutral 16 CSS modes deliberately do not.
   */
  readonly neutral: boolean;
  /** Why this row reads the way it does, wherever that is not obvious. */
  readonly note?: string;
}

/** A decision table: every canonical reading, and the Figma spellings that produce it. */
export type FigmaTable<C extends string> = Readonly<Record<C, FigmaReading>>;

type RegisteredFigmaTable = readonly [string, Readonly<Record<string, FigmaReading>>];
const registeredFigmaTables: RegisteredFigmaTable[] = [];

const defineFigmaTable = <const T extends Readonly<Record<string, FigmaReading>>>(name: string, table: T): T => {
  registeredFigmaTables.push([name, table]);
  return table;
};

// ---------------------------------------------------------------------------
// Blend mode
// ---------------------------------------------------------------------------

/**
 * Every blend mode a Figma document can carry, read into a canonical lowercase
 * spelling. The 16 CSS modes are the neutral vocabulary; the two additive /
 * subtractive compositing modes are not, and say so.
 */
export type FigmaBlendReading = NeutralBlendMode | 'linear-dodge' | 'linear-burn';

export const FIGMA_BLEND_MODES = defineFigmaTable('blend mode', {
  normal: {
    figma: 'NORMAL',
    alsoRead: ['PASS_THROUGH'],
    neutral: true,
    // The disagreement CRY-168 exists to end. The importer has always read
    // PASS_THROUGH as `normal`, deliberately and without a warning; this SDK
    // refused it, and that refusal is what made a live sync session report
    // `0 in sync` on a page holding one frame and one rectangle — PASS_THROUGH
    // being figma's DEFAULT on every frame and group.
    //
    // The rule the resolution rests on: SYNC MUST NOT BE STRICTER THAN IMPORT ON
    // THE SAME DATA. A designer who gets one Crystal from a `.fig` import and a
    // different one from a live sync is looking at a bug, whichever behaviour is
    // individually defensible.
    //
    // What is genuinely lost: for a container, PASS_THROUGH differs from `normal`
    // only when its children use blend modes of their own, which is a minority of
    // documents. It is written back as NORMAL, so a round trip through this table
    // turns a pass-through group into a normal one.
    note: 'PASS_THROUGH reads as normal — figma\'s default container blend, which differs from normal only when the container\'s children blend',
  },
  multiply: { figma: 'MULTIPLY', neutral: true },
  screen: { figma: 'SCREEN', neutral: true },
  overlay: { figma: 'OVERLAY', neutral: true },
  darken: { figma: 'DARKEN', neutral: true },
  lighten: { figma: 'LIGHTEN', neutral: true },
  'color-dodge': { figma: 'COLOR_DODGE', neutral: true },
  'color-burn': { figma: 'COLOR_BURN', neutral: true },
  'hard-light': { figma: 'HARD_LIGHT', neutral: true },
  'soft-light': { figma: 'SOFT_LIGHT', neutral: true },
  difference: { figma: 'DIFFERENCE', neutral: true },
  exclusion: { figma: 'EXCLUSION', neutral: true },
  hue: { figma: 'HUE', neutral: true },
  saturation: { figma: 'SATURATION', neutral: true },
  color: { figma: 'COLOR', neutral: true },
  luminosity: { figma: 'LUMINOSITY', neutral: true },
  'linear-dodge': {
    figma: 'LINEAR_DODGE',
    neutral: false,
    note: 'additive compositing ("Plus lighter"). Outside the neutral 16 CSS modes, so this SDK refuses it; a reader whose own vocabulary has it — Crystal\'s `.fig` importer does — carries it under this canonical spelling',
  },
  'linear-burn': {
    figma: 'LINEAR_BURN',
    neutral: false,
    note: 'subtractive compositing, the darkening twin of linear-dodge. Outside the neutral 16 CSS modes, so this SDK refuses it; a reader whose own vocabulary has it — Crystal\'s `.fig` importer does — carries it under this canonical spelling',
  },
} as const satisfies FigmaTable<FigmaBlendReading>);

// ---------------------------------------------------------------------------
// Constraints
// ---------------------------------------------------------------------------

/**
 * Figma's `ConstraintType` is the SAME five-value model as the neutral one, so
 * every row is a total 1:1 rename and nothing here degrades.
 */
export const FIGMA_CONSTRAINTS = defineFigmaTable('constraints', {
  min: { figma: 'MIN', neutral: true },
  max: { figma: 'MAX', neutral: true },
  center: { figma: 'CENTER', neutral: true },
  stretch: { figma: 'STRETCH', neutral: true },
  scale: { figma: 'SCALE', neutral: true },
} as const satisfies FigmaTable<ConstraintValue>);

// ---------------------------------------------------------------------------
// Stroke alignment and stroke cap
// ---------------------------------------------------------------------------

/** Figma's `strokeAlign` is the neutral alignment UPPERCASED — lossless both ways. */
export const FIGMA_STROKE_ALIGNS = defineFigmaTable('stroke align', {
  inside: { figma: 'INSIDE', neutral: true },
  outside: { figma: 'OUTSIDE', neutral: true },
  center: { figma: 'CENTER', neutral: true },
} as const satisfies FigmaTable<StrokeAlign>);

/**
 * Figma's `strokeCap` carries both line caps and connector ENDPOINT DECORATIONS in
 * one enum. The three line caps map 1:1; the five decorations have no dash-cap
 * meaning at all and read as `butt` — an honest lossy read, not a throw, because
 * the stroke is still a stroke and only its endpoint decoration is lost. Both
 * consumers model the decoration itself as a separate arrowhead concept.
 */
export const FIGMA_STROKE_CAPS = defineFigmaTable('stroke cap', {
  butt: {
    figma: 'NONE',
    alsoRead: [
      'ARROW_LINES',
      'ARROW_EQUILATERAL',
      'TRIANGLE_FILLED',
      'DIAMOND_FILLED',
      'CIRCLE_FILLED',
    ],
    neutral: true,
    note: 'figma\'s five endpoint decorations have no dash-cap equivalent and read as butt; the decoration itself is a separate concept both sides model elsewhere',
  },
  round: { figma: 'ROUND', neutral: true },
  square: { figma: 'SQUARE', neutral: true },
} as const satisfies FigmaTable<StrokeCap>);

/**
 * Figma vocabularies NEITHER consumer models, named here rather than left to be
 * discovered.
 *
 * A concept absent from every table above reads as "nobody thought about it". A
 * concept named here reads as "both sides looked and neither has a word for it",
 * which is a different and checkable statement — and it is the entry a reader
 * should extend, rather than inventing a table with no readings in it.
 */
export const FIGMA_UNMODELLED_VOCABULARY: ReadonlyMap<string, string> = new Map(Object.entries({
  strokeJoin:
    'figma `strokeJoin` (MITER | BEVEL | ROUND) — neither the neutral Stroke nor Crystal\'s engine stroke carries a join, so there is no reading to record and no table to share. A joined corner arrives mitred on both sides because that is the only join either renderer draws',
}));

// ---------------------------------------------------------------------------
// Image scale mode
// ---------------------------------------------------------------------------

/**
 * A Figma image scale mode, read BOTH ways the two consumers need it.
 *
 * The terminology clash is the whole reason this is one table and not two:
 * Figma's `FILL` means "scale to fill the box and crop the overflow", which is CSS
 * `object-fit: cover` — NOT a stretch. The neutral vocabulary keeps Figma's own
 * word (`fill`), Crystal's engine uses the CSS word (`cover`), and its own `fill`
 * means the stretch that Figma has no scale mode for. Two consumers, two
 * spellings, ONE decision, so the decision is written down once with both columns
 * beside each other where a reader cannot mistake them for each other.
 */
export interface FigmaScaleModeReading extends FigmaReading {
  /** The CSS `object-fit` reading of the same Figma value. */
  readonly fit: ImageFit;
  /** The capability-registry method that carries this image-property decision. */
  readonly capability: string;
}

export const FIGMA_IMAGE_SCALE_MODES = defineFigmaTable('image scale mode', {
  fill: {
    figma: 'FILL',
    fit: 'cover',
    neutral: true,
    capability: 'node.imageAdjust',
    note: 'figma FILL = CSS object-fit: cover (scale to fill, crop the overflow). It is NOT a stretch — a stretch is CSS `fill`, which figma has no scale mode for. FILL is also figma\'s default, so an absent scale mode reads as cover',
  },
  fit: { figma: 'FIT', fit: 'contain', neutral: true, capability: 'node.imageAdjust' },
  crop: { figma: 'CROP', fit: 'crop', neutral: true, capability: 'node.imageAdjust' },
  tile: { figma: 'TILE', fit: 'tile', neutral: true, capability: 'node.imageAdjust' },
} as const satisfies Readonly<Record<ImageScaleMode, FigmaScaleModeReading>>);

// ---------------------------------------------------------------------------
// Layout grid
// ---------------------------------------------------------------------------

/**
 * Figma's layout-grid PATTERN. `COLUMNS` and `ROWS` carry an alignment, a count,
 * a section and gutter size and an offset; `GRID` carries only a section size.
 */
export const FIGMA_LAYOUT_GRID_PATTERNS = defineFigmaTable('layout grid pattern', {
  columns: { figma: 'COLUMNS', neutral: true },
  rows: { figma: 'ROWS', neutral: true },
  grid: { figma: 'GRID', neutral: true },
} as const satisfies FigmaTable<LayoutGridPattern>);

/**
 * Figma's layout-grid ALIGNMENT — a four-value model that REUSES the words the
 * constraint table uses for a different concept, which is why it is its own table
 * rather than a shared one. A grid aligned `MIN` and a node constrained `MIN` are
 * not the same decision and must not become one by accident of spelling.
 */
export const FIGMA_LAYOUT_GRID_ALIGNMENTS = defineFigmaTable('layout grid alignment', {
  min: { figma: 'MIN', neutral: true },
  max: { figma: 'MAX', neutral: true },
  center: { figma: 'CENTER', neutral: true },
  stretch: { figma: 'STRETCH', neutral: true },
} as const satisfies FigmaTable<LayoutGridAlignment>);

// ---------------------------------------------------------------------------
// Auto layout (flex)
// ---------------------------------------------------------------------------

/**
 * How a Figma frame lays its children out, read into the neutral flex mode.
 *
 * Two readings are NOT flex modes and are here rather than left out, because
 * both are things a real page contains and both used to be answered by a `switch`
 * nobody could look up:
 *
 * - `none` is Figma's DEFAULT. A frame with `layoutMode: 'NONE'` is not an
 *   auto-layout container at all, and the neutral model says that by having no
 *   flex layout rather than by a mode word — so this row exists to be read and
 *   turned into an absence, never into a horizontal row.
 * - `grid` is Figma's two-dimensional auto layout. The neutral
 *   {@link FlexLayoutConfig} is one-dimensional and has no grid member, so a
 *   `GRID` frame's layout is refused. Flattening it into a row would put a
 *   different document on the other canvas and say nothing.
 */
export type FigmaFlexModeReading = FlexLayoutMode | 'none' | 'grid';

export const FIGMA_FLEX_MODES = defineFigmaTable('flex mode', {
  horizontal: { figma: 'HORIZONTAL', neutral: true },
  vertical: { figma: 'VERTICAL', neutral: true },
  none: {
    figma: 'NONE',
    neutral: true,
    // `neutral: true` although `none` is not a member of `FlexLayoutMode`: what
    // the column claims is that this SDK's vocabulary CARRIES the value, and it
    // does — as the absence of a layout, which is a reading a caller can act on.
    // `grid` below is `false` for the opposite reason: there is nothing in the
    // neutral vocabulary that means it, not even an absence.
    note: "figma's default — the frame is not an auto-layout container. The neutral model expresses that as the ABSENCE of a flex layout, so this reads to no layout rather than to a mode",
  },
  grid: {
    figma: 'GRID',
    neutral: false,
    note: "figma's two-dimensional auto layout. The neutral FlexLayoutConfig is one-dimensional, so a GRID container's layout is refused rather than flattened into a row",
  },
} as const satisfies FigmaTable<FigmaFlexModeReading>);

/**
 * Figma's `primaryAxisAlignItems`, keyed by the neutral alignment.
 *
 * Two neutral values have `figma: null`. Figma's own enum is four-valued and has
 * no `SPACE_AROUND` or `SPACE_EVENLY`; the neutral model (and Crystal's engine,
 * and CSS) carry both. The refusal used to be a `throw` inside the figma backend
 * naming `node.autoLayoutFlex`, which is right — and it is still thrown there —
 * but the FACT that figma has no spelling now lives beside the value it is about.
 */
export const FIGMA_FLEX_PRIMARY_ALIGNS = defineFigmaTable('flex primary align', {
  min: { figma: 'MIN', neutral: true },
  center: { figma: 'CENTER', neutral: true },
  max: { figma: 'MAX', neutral: true },
  'space-between': {
    figma: 'SPACE_BETWEEN',
    alsoRead: ['SPACE_EVENLY'],
    neutral: true,
    note: "older `.fig` schemas call Figma's sole distributed alignment SPACE_EVENLY, but it is visually space-between (no end padding). The Plugin API writes the modern SPACE_BETWEEN spelling",
  },
  'space-around': {
    figma: null,
    neutral: true,
    note: "figma's primaryAxisAlignItems has no SPACE_AROUND; approximating it with SPACE_BETWEEN would move every child, so the value is refused under node.autoLayoutFlex",
  },
  'space-evenly': {
    figma: null,
    neutral: true,
    note: "figma's primaryAxisAlignItems has no SPACE_EVENLY; approximating it with SPACE_BETWEEN would move every child, so the value is refused under node.autoLayoutFlex",
  },
} as const satisfies FigmaTable<FlexPrimaryAxisAlign>);

/**
 * Figma's `counterAxisAlignItems`, keyed by the neutral cross-axis alignment — a
 * total 1:1 rename in both directions.
 */
export const FIGMA_FLEX_CROSS_ALIGNS = defineFigmaTable('flex cross align', {
  min: { figma: 'MIN', neutral: true },
  center: { figma: 'CENTER', neutral: true },
  max: { figma: 'MAX', neutral: true },
  baseline: { figma: 'BASELINE', neutral: true },
} as const satisfies FigmaTable<FlexCrossAxisAlign>);

/**
 * Figma's `layoutSizingHorizontal` / `layoutSizingVertical`, keyed by the neutral
 * CHILD sizing — the wider of the two neutral sizing unions.
 *
 * ONE table for both questions on purpose. Figma spells a container's own sizing
 * and its children's sizing with the same three words on the same two fields; the
 * neutral model narrows the CONTAINER to `fixed | hug` because a container that
 * FILLS is filling its own parent, which is a fact about it AS A CHILD and is
 * carried by {@link FlexChildLayoutConfig}. A second table over the narrower union
 * would restate two of these three rows, and two spellings of one decision is
 * exactly what this module exists to prevent.
 */
export const FIGMA_FLEX_SIZINGS = defineFigmaTable('flex sizing', {
  fixed: { figma: 'FIXED', neutral: true },
  hug: { figma: 'HUG', neutral: true },
  fill: {
    figma: 'FILL',
    neutral: true,
    note: "a CHILD sizing. Read as a CONTAINER's own widthSizing/heightSizing it has no neutral value — the neutral FlexContainerSizing is fixed|hug — and the container's fill is carried by its flex-child config instead",
  },
} as const satisfies FigmaTable<FlexChildSizing>);

/**
 * Figma's `layoutWrap`, keyed by whether the container's flow breaks onto more
 * than one line.
 *
 * `wrap` is `neutral: false` and the row exists to say so. The neutral
 * {@link FlexLayoutConfig} is a canonical NO-WRAP container — the registry's own
 * note on `node.autoLayoutFlex` says host-only values fail explicitly instead of
 * being approximated — so a wrapping figma container has no neutral reading, and
 * reading it as a single line would put a different document on the other canvas
 * and say nothing. Crystal's engine does carry a wrap, which is why this is a
 * gap in the NEUTRAL vocabulary rather than in either host.
 */
export type FigmaFlexWrapReading = 'noWrap' | 'wrap';

export const FIGMA_FLEX_WRAP = defineFigmaTable('flex wrap', {
  noWrap: { figma: 'NO_WRAP', neutral: true },
  wrap: {
    figma: 'WRAP',
    neutral: false,
    note: "the neutral FlexLayoutConfig is a canonical no-wrap container and has no wrap field, so a wrapping figma container's layout is refused rather than read as a single line. Crystal's engine models a wrap; the neutral vocabulary does not",
  },
} as const satisfies FigmaTable<FigmaFlexWrapReading>);

/**
 * Figma's `layoutPositioning`, keyed by whether the child is out of the flow.
 *
 * Keyed on the boolean's two readings rather than on `boolean` itself, because a
 * table keyed on `true` / `false` reads as nonsense at the call site and the two
 * words are what figma actually says.
 */
export type FigmaFlexPositioningReading = 'inFlow' | 'absolute';

export const FIGMA_FLEX_POSITIONING = defineFigmaTable('flex positioning', {
  inFlow: { figma: 'AUTO', neutral: true },
  absolute: { figma: 'ABSOLUTE', neutral: true },
} as const satisfies FigmaTable<FigmaFlexPositioningReading>);

// ---------------------------------------------------------------------------
// Paint kind
// ---------------------------------------------------------------------------

/**
 * Every paint kind a Figma document can carry, and the capability that decides
 * whether it crosses.
 *
 * The `capability` column is the second half of CRY-168 and the answer to a
 * defect CRY-171 uncovered: the registry called `node.gradientFill` `degrade` on
 * figma while the converter threw for `node.radialGradientFill`, a capability with
 * no registry row at all. A value the registry believed was degradable was in
 * practice a hard refusal under a name the registry had never heard of, and that
 * refusal poisoned a whole write frame.
 *
 * Naming the capability HERE, beside the value, is what makes the two agree: the
 * converter throws under the name this column gives, and a test asserts every name
 * in this column is a row the registry actually carries. Neither can move without
 * the other.
 */
export interface FigmaPaintKindReading extends FigmaReading {
  /**
   * The capability-registry method that carries this paint kind, or `null` when
   * the neutral model has no member for it — in which case there is nothing for a
   * registry row to describe, and `neutral` is `false` by the same fact. A test
   * pins both halves of that implication.
   */
  readonly capability: string | null;
}

/** The canonical paint kinds, including the ones only the `.fig` importer reads. */
export type FigmaPaintKindReadingName =
  | 'solid'
  | 'linear-gradient'
  | 'radial-gradient'
  | 'image'
  | 'angular-gradient'
  | 'diamond-gradient'
  | 'emoji';

export const FIGMA_PAINT_KINDS = defineFigmaTable('paint kind', {
  solid: { figma: 'SOLID', neutral: true, capability: 'node.solidFill' },
  'linear-gradient': { figma: 'GRADIENT_LINEAR', neutral: true, capability: 'node.gradientFill' },
  'radial-gradient': {
    figma: 'GRADIENT_RADIAL',
    neutral: true,
    capability: 'node.radialGradientFill',
    note: 'the NEUTRAL model has a radial gradient; figma can neither write one (its gradientTransform is not mapped yet) nor read one back, so both directions refuse. It has a row of its own rather than sharing node.gradientFill so that one cell can say `unavailable` on figma without claiming the same of a linear gradient',
  },
  image: { figma: 'IMAGE', neutral: true, capability: 'node.imageFill' },
  'angular-gradient': {
    figma: 'GRADIENT_ANGULAR',
    neutral: false,
    capability: null,
    note: 'the neutral Paint union has no angular member, so no capability describes it and none is invented. Crystal\'s engine has one and the .fig importer reads it into Crystal\'s own model',
  },
  'diamond-gradient': {
    figma: 'GRADIENT_DIAMOND',
    neutral: false,
    capability: null,
    note: 'the neutral Paint union has no diamond member, so no capability describes it and none is invented. Crystal\'s engine has one and the .fig importer reads it into Crystal\'s own model',
  },
  emoji: {
    figma: 'EMOJI',
    neutral: false,
    capability: null,
    note: 'a `.fig` FILE-FORMAT paint (an emoji sticker). The Plugin API never surfaces it, so this SDK can neither read nor write one; the .fig importer drops it and names the drop',
  },
} as const satisfies Readonly<Record<FigmaPaintKindReadingName, FigmaPaintKindReading>>);

/**
 * Every shared Figma decision table, accumulated as each table is declared.
 * Both consumer trees derive their owned spellings from this export, while a
 * source guard rejects any exported table that bypasses `defineFigmaTable`.
 */
export const FIGMA_TABLES: ReadonlyArray<RegisteredFigmaTable> = Object.freeze([...registeredFigmaTables]);

// ---------------------------------------------------------------------------
// Gradient transform
// ---------------------------------------------------------------------------

/**
 * A Figma 2×3 affine, as the Plugin API shapes it: two rows of three.
 *
 * The `.fig` file format spells the same matrix as six named fields
 * (`m00 m01 m02 m10 m11 m12`); that is the importer's own input shape and it
 * adapts it at its edge. What both sides must agree on — and what drift would be
 * invisible in — is the ORDER the six numbers flatten into, which is why the
 * flattening lives here rather than twice.
 */
export type FigmaAffineRows = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
];

/**
 * Figma's `gradientTransform` maps the node's normalized [0,1]² box space INTO the
 * gradient's parametric unit space — `u(x, y) = m00·x + m01·y + m02` — which is
 * EXACTLY the convention of the neutral `GradientTransform` and of Crystal's engine
 * `GradientTransform`. So flattening is a pure RESHAPE, row-major, and not a lossy
 * re-projection: the full authored rotation and shear ride through unchanged.
 *
 * What is deliberately NOT shared is the projection of that matrix down to an
 * ANGLE. The two consumers want different angles — this SDK wants the CSS bearing
 * (0° up, 90° right) recovered from row 0, and Crystal's renderer wants a
 * screen-space angle (0° left→right, 90° top→bottom) recovered by inverting the
 * matrix and walking the gradient line. Those are two questions, not one answer
 * written twice, so merging them would fabricate an agreement that does not exist.
 */
export function figmaAffineToFlat6(rows: FigmaAffineRows): GradientTransform {
  return [rows[0][0], rows[0][1], rows[0][2], rows[1][0], rows[1][1], rows[1][2]];
}

/** The inverse reshape: a flat-6 back to Figma's two rows of three. */
export function flat6ToFigmaAffine(flat: GradientTransform): FigmaAffineRows {
  return [
    [flat[0], flat[1], flat[2]],
    [flat[3], flat[4], flat[5]],
  ];
}

// ---------------------------------------------------------------------------
// Reading and writing a table
// ---------------------------------------------------------------------------

/**
 * The READ direction, DERIVED from the table rather than written beside it.
 *
 * Inverting the one table is what keeps the two directions from drifting: there is
 * no second place a spelling could be listed with a different meaning. A spelling
 * claimed by two rows is a contradiction in the table itself and throws here, at
 * the first import, rather than resolving silently to whichever row was declared
 * last.
 *
 * A row whose {@link FigmaReading.figma} is `null` contributes NO spelling, which
 * is the whole content of that `null`: figma has no word for the value, so there
 * is nothing to read it back from.
 */
export function figmaReader<C extends string>(
  table: Readonly<Record<C, FigmaReading>>,
): ReadonlyMap<string, C> {
  const index = new Map<string, C>();
  const claim = (spelling: string, canonical: C): void => {
    const held = index.get(spelling);
    if (held !== undefined) {
      throw new Error(`figma vocabulary: "${spelling}" is claimed by both "${held}" and "${canonical}"`);
    }
    index.set(spelling, canonical);
  };
  for (const canonical of Object.keys(table) as C[]) {
    const row = table[canonical];
    if (row.figma !== null) claim(row.figma, canonical);
    for (const spelling of row.alsoRead ?? []) claim(spelling, canonical);
  }
  return index;
}

/** Every Figma spelling the table accounts for, read and write directions together. */
export function figmaSpellings<C extends string>(table: Readonly<Record<C, FigmaReading>>): readonly string[] {
  return [...figmaReader(table).keys()];
}

const BLEND_READER = figmaReader(FIGMA_BLEND_MODES);
const CONSTRAINT_READER = figmaReader(FIGMA_CONSTRAINTS);
const STROKE_ALIGN_READER = figmaReader(FIGMA_STROKE_ALIGNS);
const STROKE_CAP_READER = figmaReader(FIGMA_STROKE_CAPS);
const SCALE_MODE_READER = figmaReader(FIGMA_IMAGE_SCALE_MODES);
const FIT_READER: ReadonlyMap<ImageFit, ImageScaleMode> = new Map(
  (Object.keys(FIGMA_IMAGE_SCALE_MODES) as ImageScaleMode[]).map((mode) => [
    FIGMA_IMAGE_SCALE_MODES[mode].fit,
    mode,
  ]),
);
const PAINT_KIND_READER = figmaReader(FIGMA_PAINT_KINDS);
const GRID_PATTERN_READER = figmaReader(FIGMA_LAYOUT_GRID_PATTERNS);
const GRID_ALIGNMENT_READER = figmaReader(FIGMA_LAYOUT_GRID_ALIGNMENTS);
const FLEX_MODE_READER = figmaReader(FIGMA_FLEX_MODES);
const FLEX_PRIMARY_ALIGN_READER = figmaReader(FIGMA_FLEX_PRIMARY_ALIGNS);
const FLEX_CROSS_ALIGN_READER = figmaReader(FIGMA_FLEX_CROSS_ALIGNS);
const FLEX_SIZING_READER = figmaReader(FIGMA_FLEX_SIZINGS);
const FLEX_POSITIONING_READER = figmaReader(FIGMA_FLEX_POSITIONING);
const FLEX_WRAP_READER = figmaReader(FIGMA_FLEX_WRAP);

/** Read a Figma blend-mode spelling, or `undefined` when no row accounts for it. */
export const readFigmaBlendMode = (spelling: string): FigmaBlendReading | undefined =>
  BLEND_READER.get(spelling);

/** Read a Figma constraint spelling, or `undefined` when no row accounts for it. */
export const readFigmaConstraint = (spelling: string): ConstraintValue | undefined =>
  CONSTRAINT_READER.get(spelling);

/** Read a Figma `strokeAlign` spelling, or `undefined` when no row accounts for it. */
export const readFigmaStrokeAlign = (spelling: string): StrokeAlign | undefined =>
  STROKE_ALIGN_READER.get(spelling);

/** Read a Figma `strokeCap` spelling, or `undefined` when no row accounts for it. */
export const readFigmaStrokeCap = (spelling: string): StrokeCap | undefined =>
  STROKE_CAP_READER.get(spelling);

/**
 * The CSS `object-fit` direction of the SAME rows, read back.
 *
 * `undefined` means figma has no scale mode producing that fit, which is true of
 * exactly one value: CSS `fill` is a STRETCH, and figma's four modes cannot
 * express one. A caller refuses on `undefined` rather than guessing — and does
 * not carry its own `contain → FIT` list to find out, which is what this exists
 * to prevent.
 */
export const figmaScaleModeForFit = (fit: ImageFit): ImageScaleMode | undefined =>
  FIT_READER.get(fit);

/** Read a Figma `scaleMode` spelling, or `undefined` when no row accounts for it. */
export const readFigmaScaleMode = (spelling: string): ImageScaleMode | undefined =>
  SCALE_MODE_READER.get(spelling);

/** Read a Figma paint `type`, or `undefined` when no row accounts for it. */
export const readFigmaPaintKind = (spelling: string): FigmaPaintKindReadingName | undefined =>
  PAINT_KIND_READER.get(spelling);

/** Read a Figma layout-grid `pattern`, or `undefined` when no row accounts for it. */
export const readFigmaLayoutGridPattern = (spelling: string): LayoutGridPattern | undefined =>
  GRID_PATTERN_READER.get(spelling);

/** Read a Figma layout-grid `alignment`, or `undefined` when no row accounts for it. */
export const readFigmaLayoutGridAlignment = (spelling: string): LayoutGridAlignment | undefined =>
  GRID_ALIGNMENT_READER.get(spelling);

/** Read a Figma `layoutMode`, or `undefined` when no row accounts for it. */
export const readFigmaFlexMode = (spelling: string): FigmaFlexModeReading | undefined =>
  FLEX_MODE_READER.get(spelling);

/** Read a Figma `primaryAxisAlignItems`, or `undefined` when no row accounts for it. */
export const readFigmaFlexPrimaryAlign = (spelling: string): FlexPrimaryAxisAlign | undefined =>
  FLEX_PRIMARY_ALIGN_READER.get(spelling);

/** Read a Figma `counterAxisAlignItems`, or `undefined` when no row accounts for it. */
export const readFigmaFlexCrossAlign = (spelling: string): FlexCrossAxisAlign | undefined =>
  FLEX_CROSS_ALIGN_READER.get(spelling);

/** Read a Figma `layoutSizing*`, or `undefined` when no row accounts for it. */
export const readFigmaFlexSizing = (spelling: string): FlexChildSizing | undefined =>
  FLEX_SIZING_READER.get(spelling);

/** Read a Figma `layoutWrap`, or `undefined` when no row accounts for it. */
export const readFigmaFlexWrap = (spelling: string): FigmaFlexWrapReading | undefined =>
  FLEX_WRAP_READER.get(spelling);

/** Read a Figma `layoutPositioning`, or `undefined` when no row accounts for it. */
export const readFigmaFlexPositioning = (spelling: string): FigmaFlexPositioningReading | undefined =>
  FLEX_POSITIONING_READER.get(spelling);

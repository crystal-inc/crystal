/**
 * What canvas sync carries, what each carried property is MEASURED IN, and
 * therefore how close two readings of it have to be before they are the same
 * reading.
 *
 * This table exists because the two sides do not store geometry the same way. A
 * design tool normalizes placement through a transform matrix, so a written
 * `100` reads back as `99.99999`. Comparing exactly would classify every one of
 * our own writes as a fresh human edit, write it back, read a new rounding, and
 * loop forever — which is the failure canvas sync's echo filter exists to
 * prevent.
 *
 * The fix is NOT one epsilon. A tolerance is a statement about a unit: a
 * thousandth of a pixel is below anything a person can place, while a
 * thousandth of anything else may be enormous or meaningless. So the tolerance
 * belongs to the property's TYPE, and a property with no single measurement
 * carries `null` rather than a `0` that reads like a very small epsilon.
 *
 * Two kinds of property carry `null`, for two different reasons:
 *
 * - **Unmeasured** — a name, a flag, a blend word. There is no distance between
 *   two of them to be tolerant about.
 * - **Composite in MIXED units** — a paint set holds colour channels on 0..1
 *   next to gradient stops on 0..1 next to an image scale; a stroke set holds
 *   channels next to a weight in pixels; an effect set holds a radius in pixels
 *   next to a colour. No single number is a tolerance for all of them, and
 *   inventing one would be the borrowed epsilon this table exists to refuse. They
 *   are compared exactly, structurally. That is safe for the same reason
 *   placement is not: these values are stored as written, not re-derived through
 *   a matrix, so a host does not hand them back rounded.
 *
 * A composite in ONE unit is different again — a per-corner radius is four
 * pixels — so it keeps a real numeric tolerance and applies it to every number
 * inside.
 *
 * Two compile-time guards keep the table honest: {@link SYNC_PROPERTY_TYPES} is
 * exhaustive over {@link SyncProperty}, and {@link SYNC_PROPERTY_TOLERANCE} is
 * exhaustive over {@link SyncPropertyType}. Adding a property therefore forces
 * naming its type, and adding a type forces stating how close is close enough.
 *
 * What this table does NOT decide is whether a property is carried at all. That
 * is the capability registry's answer, derived at runtime in `../capability`.
 */

/**
 * Every property canvas sync compares across the boundary.
 *
 * Deliberately not `kind`, and not the parent or the sibling order: those are a
 * node's STRUCTURE, they are what a create / delete / place operation is about,
 * and folding them in here would let a structural difference be answered with a
 * property update.
 */
export type SyncProperty =
  | 'x'
  | 'y'
  | 'width'
  | 'height'
  | 'rotation'
  | 'name'
  | 'opacity'
  | 'visible'
  | 'locked'
  | 'blendMode'
  | 'cornerRadius'
  | 'fills'
  | 'strokes'
  | 'effects'
  | 'characters'
  /**
   * Whether this container clips what overflows it.
   *
   * Absent on a node with no such notion — a rectangle neither clips nor fails
   * to clip — which is a different fact from `false` and the one the reconciler
   * needs: carrying `false` onto a shape with no switch would ask the far side
   * to turn something off that is not there.
   */
  | 'clipContent'
  /** How the node moves and stretches when its parent frame resizes. */
  | 'constraints'
  /**
   * This container's auto layout, or `null` when it can hold one and has none.
   *
   * `null` rather than absent, and the difference is load-bearing: absent means
   * "this side cannot report it" and the reconciler leaves such a property
   * alone, so a frame that STOPPED being an auto-layout container could never
   * say so and the other side would keep the layout for ever.
   */
  | 'flexLayout'
  /**
   * This node's place in its PARENT's auto layout. ABSENT when the parent has
   * none — never `null`, and the asymmetry with {@link flexLayout} is
   * deliberate: a container losing its layout is a change someone MADE and has
   * to cross, while a child losing its place in a flow is only what that looks
   * like from below. Giving it a value would ask the far side to write a config
   * against a parent with no flow to state it in.
   *
   * Carried separately from {@link flexLayout} because it is a different node's
   * fact, and ordered after it in {@link SYNC_PROPERTY_TYPES} for a reason
   * stated there.
   */
  | 'flexChild'
  /** The frame's layout-grid overlay. Empty is a value; absent is not. */
  | 'layoutGrids'
  /**
   * Whether this node's style comes from a SHARED style rather than from itself.
   *
   * Reported by nobody and carried by nobody — it exists so the pairing can SAY
   * so, exactly like {@link instanceOverrides} and {@link paintVisibility}. The
   * registry declares `node.styleBinding` unavailable, because a binding carries
   * the style's IDENTITY and the neutral SDK models no style at all. The style's
   * VALUES still cross as ordinary fills, strokes and effects; what does not is
   * the link, so editing the style afterwards moves one document and not the
   * other. Naming it is the difference between a stated loss and a designer
   * discovering it a week later.
   */
  | 'styleBinding'
  /**
   * Whether this node masks its siblings.
   *
   * Carried like any other flag AS FAR AS THE TABLE IS CONCERNED — what makes it
   * different is stated where it belongs, in `../capability`: it is
   * CONSTITUTIVE, so a node that has it cannot cross at all while the registry
   * refuses it, instead of crossing with one fewer detail.
   */
  | 'isMask'
  /**
   * A variant component's coordinates on its set's axes, keyed by AXIS NAME.
   *
   * By name because the two hosts have no common key space — one names an axis
   * and the other mints an id for it — so a raw host key is meaningless to
   * anyone but its host. The name is what the designer typed on both.
   */
  | 'variantProperties'
  /**
   * An instance's typed component-property values, keyed by property NAME.
   *
   * Each entry carries its TYPE beside its value — `{ type, value }`, the
   * neutral read model's own shape. The type travels because a side that has
   * never heard of the property has to create somewhere to put the value, and
   * inferring "boolean or text" from the value would mis-file an instance-swap
   * target as a piece of text. Carrying it is the difference between a value
   * that lands and a value that lands somewhere wrong.
   */
  | 'componentProperties'
  /**
   * Whether this instance carries per-layer overrides.
   *
   * Reported by nobody and carried by nobody — it exists so the pairing can SAY
   * so. The registry declares `node.instanceOverrides` unavailable (figma
   * exposes overrides only as the sublayer nodes themselves, crystal carries an
   * explicit layer-path model, and neither reads as the other), and naming it
   * here is what puts it in the pairing's cut list instead of leaving a designer
   * to discover that an overridden label crossed as the component's default.
   */
  | 'instanceOverrides'
  /**
   * A component set's typed property DEFINITIONS — each one's default and, for
   * an instance-swap, its options.
   *
   * Reported by nobody and carried by nobody, like {@link instanceOverrides},
   * and here for the same reason: so the pairing can SAY so. Neither host can
   * author a definition through the neutral surface, so a value arriving for a
   * property the receiving set has never heard of lands in a definition minted
   * with an EMPTY default. Naming that is the difference between a stated loss
   * and a designer wondering who chose that default.
   */
  | 'componentPropertyDefs'
  /**
   * Whether an individual fill or stroke is hidden.
   *
   * Reported by nobody and carried by nobody, like the two above, and here for
   * the same reason: so the pairing can SAY so. Both hosts carry a `visible`
   * flag per paint; the neutral `Paint` does not, so a hidden fill reads as a
   * visible one and compares equal to it. Naming it is what turns "hiding a
   * fill quietly did not travel" into a loss a designer is told about once.
   *
   * The write side follows from the same fact: a value nobody carries must not
   * be ASSERTED either, so the workspace port preserves the flag the document
   * already holds rather than re-stating `true` on every sync write.
   */
  | 'paintVisibility';

/**
 * The measurement a property IS — the thing a tolerance can be stated about.
 *
 * `'text'`, `'flag'` and `'blend-token'` are separate even though all three
 * compare exactly: they are different vocabularies, and collapsing them would
 * mean the next text-like property silently inherits whatever a boolean decided.
 */
export type SyncPropertyType =
  | 'length-px'
  | 'angle-deg'
  | 'ratio'
  | 'corner-radius'
  | 'text'
  | 'flag'
  | 'blend-token'
  | 'paint-set'
  | 'stroke-set'
  | 'effect-set'
  | 'variant-map'
  | 'component-property-map'
  | 'override-set'
  | 'constraint-pair'
  | 'flex-layout'
  | 'flex-child'
  | 'layout-grid-set'
  | 'style-binding';

/**
 * The ORDER here is the order properties are written in, because
 * {@link SYNC_PROPERTIES} is derived from it and every writer iterates that.
 *
 * One pair depends on it, and the reason is a fact about one node rather than
 * about parents and children: figma gates HUG child sizing on the node's OWN
 * `layoutMode` (a hug child must be a text node or an auto-layout frame), so a
 * frame that becomes an auto-layout container and a hug child in the same frame
 * has to have its own layout written first. Parents before children is a
 * separate ordering and comes from the page walk, not from this table.
 */
export const SYNC_PROPERTY_TYPES = {
  x: 'length-px',
  y: 'length-px',
  width: 'length-px',
  height: 'length-px',
  rotation: 'angle-deg',
  name: 'text',
  opacity: 'ratio',
  visible: 'flag',
  locked: 'flag',
  blendMode: 'blend-token',
  cornerRadius: 'corner-radius',
  fills: 'paint-set',
  strokes: 'stroke-set',
  effects: 'effect-set',
  characters: 'text',
  clipContent: 'flag',
  constraints: 'constraint-pair',
  layoutGrids: 'layout-grid-set',
  flexLayout: 'flex-layout',
  flexChild: 'flex-child',
  styleBinding: 'style-binding',
  isMask: 'flag',
  variantProperties: 'variant-map',
  componentProperties: 'component-property-map',
  instanceOverrides: 'override-set',
  componentPropertyDefs: 'override-set',
  paintVisibility: 'flag',
} as const satisfies Record<SyncProperty, SyncPropertyType>;

/**
 * Every carried property, in one order.
 *
 * `Object.keys` of the type table rather than a second literal list: a property
 * that named its type but was left out of a hand-written list would silently
 * stop being compared, which is the exact drift this whole module exists to
 * prevent.
 */
export const SYNC_PROPERTIES = Object.keys(SYNC_PROPERTY_TYPES) as readonly SyncProperty[];

/**
 * How far apart two readings of one type may be and still be the same reading.
 *
 * `null` means no single distance exists over the type — see the header for the
 * two ways that happens — so the values are compared exactly.
 *
 * A thousandth of a pixel: transform-matrix normalization moves a placement by
 * around a hundred-thousandth, and no design tool lets a person place anything
 * that finely, so this is comfortably above the noise and comfortably below
 * intent. A rotation is DECOMPOSED out of the same matrix, so it is noisier
 * still in principle, but a thousandth of a degree is likewise far below intent.
 * A ratio lives on 0..1, where a thousandth would be a visible step, so it is
 * three orders tighter.
 */
export const SYNC_PROPERTY_TOLERANCE = {
  'length-px': 0.001,
  'angle-deg': 0.001,
  ratio: 0.000001,
  'corner-radius': 0.001,
  text: null,
  flag: null,
  'blend-token': null,
  'paint-set': null,
  'stroke-set': null,
  'effect-set': null,
  // A variant coordinate is a WORD off a closed list ("Large"), a component
  // property is a word or a flag, and an override set is not measured at all.
  // None of the three has a distance between two readings to be tolerant about,
  // and none is re-derived through a matrix, so exact is both right and safe.
  'variant-map': null,
  'component-property-map': null,
  'override-set': null,
  // A constraint pair is two words off a closed list and a style binding is a
  // name; neither has a distance between two readings.
  'constraint-pair': null,
  'style-binding': null,
  // The three composites below are in MIXED units, like a paint set: a flex
  // layout holds pixel paddings next to alignment WORDS, a flex child holds
  // pixel clamps next to sizing words, and a layout grid holds a count next to
  // a band width next to a colour. No single number is a tolerance for all of
  // them, and borrowing one would be the invented epsilon this table refuses.
  //
  // Exact is also SAFE here for the reason the header gives: none of the three
  // is re-derived through a transform matrix. A host hands back the paddings and
  // band sizes it was given, so there is no rounding to be tolerant about.
  'flex-layout': null,
  'flex-child': null,
  'layout-grid-set': null,
} as const satisfies Record<SyncPropertyType, number | null>;

/** A caller's per-TYPE widening. There is deliberately no per-property one. */
export type SyncToleranceOverrides = Partial<Record<SyncPropertyType, number>>;

/**
 * The value shapes a carried property can hold — JSON, and nothing else.
 *
 * A paint, a stroke and an effect cross the boundary as the neutral structures
 * both sides already speak. Canvas sync deliberately does not model them: it
 * compares them and moves them, and a package that understood their fields
 * would be a second, drifting copy of the SDK's read model.
 */
export type SyncPropertyValue =
  | number
  | string
  | boolean
  | null
  | readonly SyncPropertyValue[]
  | { readonly [key: string]: SyncPropertyValue };

/** A partial bag of carried properties, as one side reports them. */
export type SyncPropertyBag = { readonly [K in SyncProperty]?: SyncPropertyValue };

/** How close two readings of `property` may be. `null` when it is not measured. */
export function toleranceFor(property: SyncProperty, overrides?: SyncToleranceOverrides): number | null {
  const type = SYNC_PROPERTY_TYPES[property];
  return overrides?.[type] ?? SYNC_PROPERTY_TOLERANCE[type];
}

/** Exact, structural equality. Key ORDER never matters; key SET always does. */
function sameExactly(left: SyncPropertyValue, right: SyncPropertyValue): boolean {
  if (left === null || right === null) return left === right;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((entry, index) => sameExactly(entry, right[index] as SyncPropertyValue));
  }
  if (typeof left === 'object' || typeof right === 'object') {
    if (typeof left !== 'object' || typeof right !== 'object') return false;
    const leftFields = left as Record<string, SyncPropertyValue>;
    const rightFields = right as Record<string, SyncPropertyValue>;
    const leftKeys = Object.keys(leftFields);
    if (leftKeys.length !== Object.keys(rightFields).length) return false;
    // `Object.hasOwn` rather than `in`, because `in` walks the prototype chain
    // and would answer `true` for `toString`, `constructor` and `hasOwnProperty`
    // on any object — so a set holding one of those as a field name would be
    // called equal to one that does not hold it at all. `Object.keys` above
    // counts own members only, so the two halves of this comparison have to be
    // asking about the same set of keys or the count guard means nothing.
    return leftKeys.every(
      (key) => Object.hasOwn(rightFields, key) && sameExactly(leftFields[key]!, rightFields[key]!),
    );
  }
  return typeof left === typeof right && left === right;
}

/**
 * Numeric equality within `tolerance`, over a value that is a number or a
 * homogeneous structure of numbers in ONE unit (a per-corner radius).
 *
 * Anything non-numeric inside is NOT equal rather than falling back to an exact
 * comparison, because a mixed structure reaching a numeric type means the type
 * was chosen wrongly, and a quiet fallback would hide that behind a sync that
 * looks correct.
 */
function sameWithin(left: SyncPropertyValue, right: SyncPropertyValue, tolerance: number): boolean {
  if (typeof left === 'number' || typeof right === 'number') {
    if (typeof left !== 'number' || typeof right !== 'number') return false;
    // A non-finite length names no position, so it is equal to nothing —
    // including itself.
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    return Math.abs(left - right) <= tolerance;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((entry, index) => sameWithin(entry, right[index] as SyncPropertyValue, tolerance));
  }
  return false;
}

/**
 * Are these two readings of the same property the same reading?
 *
 * Mismatched shapes are NOT equal and are never coerced — a `'100'` arriving
 * where a number belongs is a client bug, and quietly agreeing with it would
 * hide the bug behind a correct-looking sync.
 *
 * A property ABSENT on one side and present on the other is not equal either:
 * absence means "this side cannot report it", and treating that as agreement
 * would let a side that stopped reporting a property silently freeze it.
 */
export function sameValue(
  property: SyncProperty,
  left: SyncPropertyValue | undefined,
  right: SyncPropertyValue | undefined,
  overrides?: SyncToleranceOverrides,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  const tolerance = toleranceFor(property, overrides);
  return tolerance === null ? sameExactly(left, right) : sameWithin(left, right, tolerance);
}

/** Every property in either bag whose two readings differ. Stable order. */
export function changedProperties(
  left: SyncPropertyBag,
  right: SyncPropertyBag,
  overrides?: SyncToleranceOverrides,
): readonly SyncProperty[] {
  return SYNC_PROPERTIES.filter((property) => !sameValue(property, left[property], right[property], overrides));
}

/** Keep only the properties a boundary carries. */
export function pickProperties(bag: SyncPropertyBag, carried: (property: SyncProperty) => boolean): SyncPropertyBag {
  const picked: { [K in SyncProperty]?: SyncPropertyValue } = {};
  for (const property of SYNC_PROPERTIES) {
    if (bag[property] !== undefined && carried(property)) picked[property] = bag[property];
  }
  return picked;
}

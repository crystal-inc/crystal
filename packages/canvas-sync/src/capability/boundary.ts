/**
 * The boundary — what canvas sync can carry — DERIVED from the capability
 * registry at runtime.
 *
 * The rule this module exists to enforce: **there is no hand-maintained list of
 * exceptions.** A second list drifts from the first and the drift is invisible,
 * so the only thing kept here is a TRANSLATION — which registry capability a
 * node kind or a carried property needs — and the registry alone decides whether
 * that capability exists and is available on both sides. A kind or property
 * whose capability the registry does not carry is cut, automatically, with no
 * edit here.
 *
 * The corollary is the other half of the ticket: **no new design capability is
 * introduced by syncing.** If the registry says a host cannot do it, sync cannot
 * do it either — it is cut and named, never approximated and never built.
 *
 * The registry itself is passed in as DATA rather than imported, for the same
 * reason nothing else in this package imports a host SDK: the reconciler and
 * everything it rests on stay plain objects in and plain objects out, so every
 * decision below is a table test over literals. `@glaze/universal-plugin`'s
 * `CAPABILITIES` satisfies {@link CapabilityRow} structurally, so the production
 * wiring hands over the real registry with no adapter in between.
 */

import { SYNC_PROPERTIES, type SyncProperty } from '../properties';

/**
 * The part of a capability-registry row this package needs.
 *
 * Structural on purpose: the registry's own row carries a route, analyzer
 * syntax, a tier and create-config metadata, none of which says anything about
 * whether two documents can exchange a value. Naming only the two fields that do
 * keeps this from becoming a second definition of a capability.
 */
export interface CapabilityRow {
  readonly method: string;
  /** Host id → the registry's audited support word for that host. */
  readonly hosts: Readonly<Record<string, string>>;
}

/**
 * The one support word that means "cut it".
 *
 * Everything else the registry can say — `map`, `emulate`, `degrade` — means the
 * value crosses, possibly with a loss the registry has already audited and
 * accepted. Sync does not re-litigate those: a degrade is the host's documented
 * behaviour, not an approximation canvas sync invented.
 */
const UNAVAILABLE = 'unavailable';

/**
 * Every node kind the neutral read model can hand us, and the registry
 * capability creating one would need.
 *
 * This is a translation, NOT a decision. A kind whose method is absent from the
 * registry — or unavailable on either side — is cut. Several entries below name
 * a method no row carries today (`node.create.polygon`, `node.create.group`, …):
 * that is the point. They are cut for exactly as long as the registry has no row
 * for them, and adding one is the whole edit.
 *
 * Method names follow the registry's own convention, where `node.create` carries
 * the createable core (`rect` · `ellipse` · `frame` · `text`) and a kind outside
 * it earns a row of its own, as `node.create.line` already does.
 *
 * The KEYS are the SDK's neutral read vocabulary verbatim, so a client that has
 * already mapped its host words to neutral ones hands them straight over. A word
 * absent from this table — a host type with no neutral reading, which travels
 * under the host's own word — is cut, which is what lets the message name the
 * element the designer is looking at.
 */
export const SYNC_KIND_CAPABILITY = {
  rect: 'node.create',
  ellipse: 'node.create',
  frame: 'node.create',
  text: 'node.create',
  line: 'node.create.line',
  group: 'node.create.group',
  section: 'node.create.section',
  image: 'node.create.image',
  path: 'node.create.path',
  arrow: 'node.create.arrow',
  slice: 'node.create.slice',
  polygon: 'node.create.polygon',
  star: 'node.create.star',
  component: 'node.create.component',
  componentSet: 'node.create.componentSet',
  instance: 'node.create.instance',
} as const satisfies Record<string, string>;

/** A node kind canvas sync has a translation for. Others are cut by name. */
export type SyncNodeKind = keyof typeof SYNC_KIND_CAPABILITY;

/**
 * Which registry capability each carried property rides on.
 *
 * Exhaustive over {@link SyncProperty} by construction, so a property added to
 * the table in `../properties` is a compile error here until it says which
 * capability carries it. That is what keeps "the registry decides" true for
 * every property rather than for the ones somebody remembered.
 */
export const SYNC_PROPERTY_CAPABILITY = {
  x: 'node.transform',
  y: 'node.transform',
  width: 'node.transform',
  height: 'node.transform',
  rotation: 'node.transform',
  name: 'node.transform',
  opacity: 'node.opacity',
  visible: 'node.visible',
  locked: 'node.locked',
  blendMode: 'node.blendMode',
  cornerRadius: 'node.cornerRadius',
  fills: 'node.solidFill',
  strokes: 'node.solidStroke',
  effects: 'node.dropShadow',
  characters: 'text.setCharacters',
  isMask: 'node.isMask',
  variantProperties: 'node.variantProps',
  componentProperties: 'node.componentProperties',
  instanceOverrides: 'node.instanceOverrides',
  componentPropertyDefs: 'node.componentPropertyDefs',
  paintVisibility: 'node.paintVisible',
} as const satisfies Record<SyncProperty, string>;

/**
 * Properties whose ABSENCE would misrepresent the node rather than simplify it.
 *
 * An ordinary carried property the registry withholds is simply not carried:
 * the node crosses and one detail does not, which is honest because the node is
 * still the node. A CONSTITUTIVE property is not like that. A mask is not a
 * rectangle that happens to have a flag set — it is a rectangle whose entire
 * purpose is the flag — so carrying it without one puts a plain shape on the
 * other canvas and says nothing. The document then looks right and is wrong,
 * which is worse than an outright refusal.
 *
 * This is the granularity the kind-level rule does not reach. "Anything the
 * registry does not know is cut" holds for a node's KIND; a known kind carrying
 * an undeclared significant property would otherwise slip through. Naming the
 * property here, and its capability above, is what puts it back under the same
 * rule — the registry still decides, and a row that made `node.isMask`
 * available would turn the cut off with no edit in this package.
 */
export const SYNC_CONSTITUTIVE_PROPERTIES: ReadonlySet<SyncProperty> = new Set<SyncProperty>(['isMask']);

/*
 * A note on what is deliberately NOT in the set above.
 *
 * Why an instance's per-layer overrides are not constitutive, though they look
 * like they belong there:
 *
 * A mask is a rectangle whose entire purpose is the flag, so a rectangle without
 * it is a different node. An instance is not like that: it is an instance of a
 * component, placed here, and it is still exactly that with one label left at
 * the component's default. The override is a detail lost, not the node's reason
 * for existing — and treating it as constitutive would cut nearly every instance
 * on a real design-system page, which would make "an instance carries across"
 * true only of instances nobody had touched.
 *
 * So it is cut as a PROPERTY and named once for the pairing: the supported
 * overrides — an instance's typed component-property values — round-trip, and
 * the unsupported per-layer ones are cut and named. The loss is real and it is
 * stated; it is not silent.
 */

/** The capabilities a structural change needs, beside the per-kind create row. */
export const SYNC_STRUCTURE_CAPABILITY = {
  /** Moving a node to a different parent, or to a different place among its siblings. */
  place: 'node.reparent',
  /** Removing a node the other side removed. */
  delete: 'node.remove',
  /**
   * Repointing an existing instance at a different component.
   *
   * No host can, so this is refused for every pairing and said once at pairing
   * time. It is here rather than nowhere because a pairing that cannot rebind
   * has to tell someone: an instance whose two sides come to disagree about
   * which component it is of is cut and named at that moment, and this is the
   * sentence that explains why beforehand.
   */
  bind: 'node.instanceSwap',
} as const;

export type SyncStructuralChange = keyof typeof SYNC_STRUCTURE_CAPABILITY;

/**
 * Why the boundary cut something, in the registry's own terms.
 *
 * Two distinct facts, kept apart because a designer reading the message can act
 * on them differently: an unknown kind may become known when the product grows,
 * while an unavailable one is a decision the registry has already audited.
 */
export type CapabilityVerdict =
  | { readonly carried: true }
  | {
      readonly carried: false;
      /** The registry method that would have carried it. */
      readonly method: string;
      /** The host whose cell refused, or `null` when no row exists at all. */
      readonly host: string | null;
    };

const CARRIED: CapabilityVerdict = { carried: true };

/**
 * What one pairing can carry.
 *
 * Built once per pairing from the registry and the two host ids involved, then
 * asked. Both hosts have to be able to do a thing for it to cross: a property
 * Crystal can hold but the client cannot write is not a property that
 * round-trips, and carrying it one way would be the silent half-loss the
 * fidelity rule refuses.
 */
export interface SyncCapabilityBoundary {
  /** The host ids this boundary was built for, in the order they were given. */
  readonly hosts: readonly string[];
  kind(kind: string): CapabilityVerdict;
  property(property: SyncProperty): CapabilityVerdict;
  structure(change: SyncStructuralChange): CapabilityVerdict;
  /** Every carried property, so a caller can filter a bag without asking one by one. */
  readonly properties: readonly SyncProperty[];
  /**
   * Constitutive properties this pairing CANNOT carry — the ones whose presence
   * on a node makes the whole node uncarriable.
   */
  readonly constitutiveRefusals: readonly SyncProperty[];
  carriesProperty(property: SyncProperty): boolean;
  carriesKind(kind: string): boolean;
}

export interface SyncCapabilityBoundaryOptions {
  /** The capability registry, verbatim. */
  readonly registry: readonly CapabilityRow[];
  /**
   * The host ids on both ends of the pairing — Crystal's own, and the client's.
   * A capability has to be available on every one of them to be carried.
   */
  readonly hosts: readonly string[];
}

export function createCapabilityBoundary(options: SyncCapabilityBoundaryOptions): SyncCapabilityBoundary {
  const rows = new Map(options.registry.map((row) => [row.method, row]));

  const verdicts = new Map<string, CapabilityVerdict>();
  const verdictFor = (method: string): CapabilityVerdict => {
    const cached = verdicts.get(method);
    if (cached !== undefined) return cached;

    const row = rows.get(method);
    let verdict: CapabilityVerdict;
    if (row === undefined) {
      // No row at all. Not an oversight to be worked around here — the registry
      // is where a capability comes into existence.
      verdict = { carried: false, method, host: null };
    } else {
      const refusing = options.hosts.find((host) => (row.hosts[host] ?? UNAVAILABLE) === UNAVAILABLE);
      verdict = refusing === undefined ? CARRIED : { carried: false, method, host: refusing };
    }
    verdicts.set(method, verdict);
    return verdict;
  };

  const kind = (name: string): CapabilityVerdict => {
    const method = (SYNC_KIND_CAPABILITY as Record<string, string | undefined>)[name];
    // A kind with no translation is a kind the neutral read model has no word
    // for. It is cut under its own host word, which is what lets the message
    // name the element the designer is looking at.
    return method === undefined ? { carried: false, method: `node.create.${name}`, host: null } : verdictFor(method);
  };

  const property = (name: SyncProperty): CapabilityVerdict => verdictFor(SYNC_PROPERTY_CAPABILITY[name]);

  return {
    hosts: options.hosts,
    kind,
    property,
    structure: (change) => verdictFor(SYNC_STRUCTURE_CAPABILITY[change]),
    properties: SYNC_PROPERTIES.filter((name) => property(name).carried),
    constitutiveRefusals: SYNC_PROPERTIES.filter(
      (name) => SYNC_CONSTITUTIVE_PROPERTIES.has(name) && !property(name).carried,
    ),
    carriesProperty: (name) => property(name).carried,
    carriesKind: (name) => kind(name).carried,
  };
}

/** One sentence a designer reads, naming the element and the reason. */
export function describeVerdict(verdict: Extract<CapabilityVerdict, { carried: false }>): string {
  return verdict.host === null
    ? `${verdict.method} is not a capability this build carries`
    : `${verdict.method} is unavailable on ${verdict.host}`;
}

/**
 * The boundary — what canvas sync can carry — DERIVED from the capability
 * registry at runtime.
 *
 * The registry is the CEILING: nothing here may carry a capability either host
 * declares unavailable. Availability is not sufficient, because the registry
 * describes host APIs and cannot prove that these two sync ports read, write or
 * build a value. The declarations below therefore narrow that ceiling with
 * explicit facts about this implementation.
 *
 * What IS written down here are answers the registry cannot give, because they
 * are facts about this code rather than about a host: which registry capability
 * a kind or a property rides on ({@link SYNC_KIND_CAPABILITY},
 * {@link SYNC_PROPERTY_CAPABILITY}), which kinds either end can actually BUILD
 * ({@link SYNC_BUILDABLE_KINDS}), which capabilities exist only to be refused
 * ({@link SYNC_DECLARED_REFUSALS}), and which properties take their whole node
 * with them ({@link SYNC_CONSTITUTIVE_PROPERTIES}). Each is a claim a test can
 * check against the registry and the real port readers.
 * `__tests__/capability/totality.test.ts` fails on a registry row none of them
 * accounts for, and on a carried property neither port reads.
 *
 * The corollary is the other half of the ticket: **no new design capability is
 * introduced by syncing.** If the registry says a host cannot do it, sync cannot
 * do it either — it is cut and named, never approximated and never built.
 *
 * The registry itself is passed in as DATA rather than imported, for the same
 * reason nothing else in this package imports a host SDK: the reconciler and
 * everything it rests on stay plain objects in and plain objects out, so every
 * decision below is a table test over literals. `@crystal/universal-plugin`'s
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
 * for them.
 *
 * A registry row is one HALF of the answer for a kind, and it used to be read as
 * the whole of it. The registry says what may cross; it says nothing about
 * whether either end can build one — see {@link SYNC_BUILDABLE_KINDS}, which is
 * the other half and is what stops a new row turning into a create the wire
 * refuses on every pass.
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
 * The kinds this pairing's two ends can actually BUILD.
 *
 * A statement about this code, not about what may cross — the registry still
 * decides that, and a kind whose capability it withholds is cut whatever this
 * says. What this adds is the other half of the question, which the registry
 * cannot answer: whether anything on either side knows how to make one.
 *
 * The table above names a method for every kind the neutral read model has a
 * word for, including eight the registry has no row for at all. That is
 * deliberate — they are cut until it grows one — but it hid a hole: the moment
 * the registry DID grow `node.create.polygon`, the boundary would report a
 * polygon carried while the wire refused every create, per frame, for ever.
 * A refusal per frame is exactly the resting place CRY-171 found and CRY-164
 * exists to close, so a kind nothing can build is CUT here, at pairing time,
 * with a reason.
 *
 * The set is the INTERSECTION of what the two ports implement today: the SDK's
 * five createable primitives (`NodeKind`) plus its three component kinds. The
 * figma client's `CREATORS` is the narrower of the two — Crystal's `bornAs`
 * builds a superset, `group` among it — and a kind in one builder and not the
 * other would be a refusal at write time, which is why the intersection is what
 * this says.
 *
 * A test checks every kind here against the REGISTRY. Nothing checks it against
 * the two builders, because both live outside this package's `src`, so the set
 * can still drift — in the safe direction, since a new builder leaves its kind
 * cut here until somebody says so.
 */
export const SYNC_BUILDABLE_KINDS: ReadonlySet<SyncNodeKind> = new Set<SyncNodeKind>([
  'rect',
  'ellipse',
  'frame',
  'text',
  'line',
  'component',
  'componentSet',
  'instance',
]);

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
  clipContent: 'node.clipContent',
  constraints: 'node.constraints',
  layoutGrids: 'node.autoLayoutGrid',
  flexLayout: 'node.autoLayoutFlex',
  flexChild: 'node.autoLayoutFlexChild',
  styleBinding: 'node.styleBinding',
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

/**
 * Capabilities this package NAMES in order to refuse them, and carries under no
 * circumstances.
 *
 * Every one has a registry row declaring it `unavailable` today, and every one
 * is here because the two facts are independent: the registry says what a HOST
 * can do and says nothing about whether either PORT implements it. A cell
 * flipped to `map` would make the boundary report the capability carried while
 * nothing had ever written one — the same third state this whole ticket is
 * about, arriving from the other direction. The totality guard reads this set
 * to refuse that, and a test asserts each row is still `unavailable`, so the
 * two halves cannot come to disagree in silence.
 *
 * `node.isMask` is the one worth reading twice, and the one a re-review caught
 * missing. The figma client DOES report a mask — precisely so it can be cut, as
 * a constitutive property — and Crystal's port reports nothing at all. So it is
 * as uncarriable as the rest, and making it available would not merely fail to
 * carry a mask: it would empty `constitutiveRefusals`, and every masked node
 * would quietly stop being cut and named.
 *
 * Keyed by METHOD rather than by property so a structural refusal
 * (`node.instanceSwap`) sits with the rest instead of needing a second set.
 *
 * A capability leaves this set by being implemented, not by being flipped.
 */
export const SYNC_DECLARED_REFUSALS: ReadonlySet<string> = new Set<string>([
  'node.isMask',
  'node.instanceOverrides',
  'node.componentPropertyDefs',
  'node.paintVisible',
  'node.styleBinding',
  'node.instanceSwap',
]);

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
 * The hosts whose canvas-sync PORT can carry page structure.
 *
 * Both ends of a pairing have to be in it, for the same reason a capability has
 * to be available on both: a page created on one side and impossible on the
 * other does not round-trip, and carrying it one way would be the silent
 * half-loss the fidelity rule refuses.
 *
 * Crystal is here through `WorkspaceDoc`'s own page CRUD, and the figma client
 * through `figma.createPage()` and `figma.root`. Penpot has no canvas-sync
 * client at all, which is the same reason it is absent from every other
 * port-level claim in this package.
 *
 * Nothing checks this against the two ports, for the same reason nothing checks
 * {@link SYNC_BUILDABLE_KINDS} against the two builders: both live outside this
 * package's `src`. So it can drift — and only in the UNSAFE direction here,
 * unlike that set: a port that lost its page CRUD would keep being advertised as
 * carrying pages, and the writes would refuse at the far side instead of being
 * cut at pairing time. What stands against that today is that each port's own
 * suite exercises all four operations end to end.
 */
export const SYNC_PAGE_HOSTS: ReadonlySet<string> = new Set<string>(['crystal', 'figma']);

/**
 * The hosts whose port can move an ELEMENT from one page to another.
 *
 * A narrower set than {@link SYNC_PAGE_HOSTS}, and the narrowing is a fact about
 * Crystal rather than a preference: its scene graphs are PER PAGE and neither
 * can name a node in the other, so `@repo/workspace` has no cross-page move at
 * all. Synthesising one — delete here, rebuild there — would mint a new node id
 * for a node nobody deleted and rebuild it from whatever this side could read,
 * which is a guess dressed as a move.
 *
 * So no pairing carries it today, it is said once at pairing time beside the
 * other cuts, and an element the two sides come to hold on different pages is
 * CUT and named rather than left silently in two places. Widening this set is
 * the whole edit that turns it on, once a port can perform the move.
 */
export const SYNC_PAGE_RELOCATE_HOSTS: ReadonlySet<string> = new Set<string>(['figma']);

/**
 * Changes to a file's PAGES, each with the sentence a designer reads and the
 * hosts whose canvas-sync port can make it.
 *
 * ## Why this is not a registry row, and why that is not a hole
 *
 * Everything else in this module is a TRANSLATION into a registry method, because
 * the registry is what says whether a host can express a value. It has no word
 * for a page. Its unit is a node operation on the neutral op stream, or a host
 * runtime port; `PageSnapshot` carries a `pageId` and a `name` and there is no
 * page in the `Operation` union at all. So there is no cell to read here, and
 * inventing five — with the route, the analyzer syntax and the per-host facade
 * probe the registry's own honesty guardian requires of every advertised cell —
 * would mean teaching the neutral SDK a surface neither host's plugin authors
 * asked for, to hold an answer canvas sync already knows. CRY-157's rule is that
 * sync must not widen what a designer can make; widening the SDK to record a
 * fact about sync's own two ports is the same instinct one layer down.
 *
 * What this is instead is the SAME kind of statement as {@link SYNC_BUILDABLE_KINDS}:
 * a fact about THIS code, written down so that "pages do not cross" is a
 * sentence somebody wrote rather than a silence nobody noticed. A pairing with a
 * host outside a row's set carries that change not at all, says so once at
 * pairing time beside the cut properties, and cuts the content of any page that
 * would have had to be created. Nothing is attempted and half-applied.
 *
 * The `label` is the ONE spelling of each change: the pairing's cut list reads
 * it and `describeVerdict` renders it into the detail beside it, so the two
 * cannot come to describe one loss in two vocabularies.
 */
export const SYNC_PAGE_STRUCTURE = {
  /** Making a page the other side has and this one does not. */
  create: { label: 'create a page', hosts: SYNC_PAGE_HOSTS },
  /** Removing a page the other side removed. */
  delete: { label: 'delete a page', hosts: SYNC_PAGE_HOSTS },
  /** Carrying a page's name. */
  rename: { label: 'rename a page', hosts: SYNC_PAGE_HOSTS },
  /** Carrying a page's position among the file's pages. */
  move: { label: 'reorder pages', hosts: SYNC_PAGE_HOSTS },
  /** Carrying an element from one page to another. */
  relocate: { label: 'move an element to another page', hosts: SYNC_PAGE_RELOCATE_HOSTS },
} as const satisfies Record<string, { readonly label: string; readonly hosts: ReadonlySet<string> }>;

export type SyncPageChange = keyof typeof SYNC_PAGE_STRUCTURE;

/**
 * Capabilities carried by ANOTHER capability's property, named so the totality
 * guard can tell "carried elsewhere" from "carried nowhere".
 *
 * Several registry rows describe a VALUE that travels inside a property another
 * row already names: an inner shadow is an `effects` entry, a dashed stroke is a
 * `strokes` entry, an image paint's tone adjustment is a field of the image
 * paint in `fills`. There is no second property to add for them, and adding one
 * would put the same value on the wire twice.
 *
 * They are written down rather than left implicit because the alternative is
 * exactly the defect this whole ticket is about: a row nobody named, that
 * therefore nobody could tell apart from a row nobody carried. Every entry here
 * says which carrier does the work, so the claim is checkable — a test asserts
 * the carrier is itself a capability this package carries.
 */
export const SYNC_CAPABILITY_RIDES_ON: ReadonlyMap<string, { readonly carrier: string; readonly reason: string }> = new Map(
  Object.entries({
    'node.innerShadow': {
      carrier: 'node.dropShadow',
      reason: 'one neutral effect array carries every effect kind, and `effects` carries that array',
    },
    'node.layerBlur': {
      carrier: 'node.dropShadow',
      reason: 'one neutral effect array carries every effect kind, and `effects` carries that array',
    },
    'node.gradientFill': {
      carrier: 'node.solidFill',
      reason: 'a gradient is a member of the neutral Paint union, and `fills` carries the whole paint set',
    },
    'node.imageFill': {
      carrier: 'node.solidFill',
      reason:
        'an image paint is a member of the neutral Paint union, and `fills` carries the whole paint set. What it carries is the paint, INCLUDING its `imageHash` — and a hash is meaningful only inside the host that minted it, so the image itself arrives unresolved on the far side until `runtime.image` is carried too. That is the cut entry beside this one, and this ride is about the paint and not about the picture',
    },
    'node.imageAdjust': {
      carrier: 'node.solidFill',
      reason:
        "the neutral ImagePaint models the fit, the seven tone adjustments, the crop and the tile scale, so an image PAINT carries the whole patch inside `fills` and a property of its own would put the same value on the wire twice. The two hosts reach it differently and only one of them is a projection: figma has no image node at all and puts a node's image properties onto its image paint, while Crystal has a dedicated image NODE whose `image` component this never reads — that node is cut at the KIND level, because `node.create.image` has no registry row, so its adjustments are cut with it and named rather than silently missing",
    },
    'node.strokeDash': {
      carrier: 'node.solidStroke',
      reason: 'a dash pattern is a field of the neutral Stroke, and `strokes` carries the whole stroke set',
    },
    'node.perSideStroke': {
      carrier: 'node.solidStroke',
      reason: 'a per-side weight is a field of the neutral Stroke, and `strokes` carries the whole stroke set',
    },
    'text.characters': {
      carrier: 'text.setCharacters',
      reason: 'the READ half of the same text content the write half carries under `characters`',
    },
    'node.children': {
      carrier: 'node.reparent',
      reason: "a node's children are the other end of its parent link, and placement carries that link",
    },
    'node.parent': {
      carrier: 'node.reparent',
      reason: 'the parent link IS what a place operation moves',
    },
  }),
);

/**
 * Capabilities the registry reports available on both hosts that canvas sync
 * deliberately does NOT carry, each with the reason.
 *
 * This is an explicit port-level veto list. It never widens the registry: a host
 * cell can still cut a value first. It narrows capabilities both hosts expose
 * but this sync feature deliberately does not carry, so "not carried" is a
 * sentence somebody wrote rather than a silence nobody noticed. The totality
 * guard fails on a registry row that is neither carried, nor riding on something
 * carried, nor named here, so a new available row cannot slip into the third
 * state this ticket exists to close.
 */
export type SyncCutCapabilityDecision =
  | { readonly reason: string; readonly audience: 'surface'; readonly label: string }
  | { readonly reason: string; readonly audience: 'exempt'; readonly exemption: string };

const surfaceCut = (label: string, reason: string): SyncCutCapabilityDecision => ({
  reason, audience: 'surface', label,
});
const exemptCut = (exemption: string, reason: string): SyncCutCapabilityDecision => ({
  reason, audience: 'exempt', exemption,
});

/** One classified, user-facing decision for every port-level capability cut. */
export const SYNC_CUT_CAPABILITY_DECISIONS: ReadonlyMap<string, SyncCutCapabilityDecision> = new Map(
  Object.entries({
    // TODO: Carry the group OPERATION once a group KIND crosses — a
    // `node.create.group` registry row, and a creator in the figma client, which
    // is the one port that has none (Crystal's `bornAs` already makes one).
    'node.group': exemptCut(
      'Grouping is represented by carried parent and sibling placement; showing it would report a loss twice.',
      "sync never asks a host to group existing nodes, because there would be nothing to group INTO: a group's identity is a KIND, and `node.create.group` has no registry row, so every group is already cut and named at the kind level. What sync carries instead is each node's parent and its rank among its siblings, so a group's children cross under whichever container does. This entry is about the OPERATION; the kind is the registry's own answer",
    ),
    'node.ungroup': exemptCut('Ungrouping is represented by carried parent and sibling placement; showing it would report a loss twice.', 'sync carries a node\'s parent and its rank, so ungrouping arrives as reparenting. There is no separate ungroup to carry, and one would be a second way to say the same thing'),
    'node.renderedBounds': exemptCut('Rendered bounds are derived from carried authored geometry, not document content of their own.', 'a measured page-space rectangle is DERIVED from placement and never authored. Sync carries x/y/width/height/rotation, which is what a person set; carrying the derived box beside them would give two sources for one fact'),
    'selection.read': exemptCut('Selection is per-designer transient state, not content of either paired file.', 'what a person has selected is not document content, and a pairing that moved selections would move the other designer\'s cursor'),
    'pluginData.set': exemptCut('Pairing identity is Crystal bookkeeping and canvas sync deliberately writes no plugin data into the client file.', 'CRY-157 holds the identity mapping entirely on Crystal\'s side and writes nothing into the user\'s Figma file — plugin-data writes raise their own change events, so the guard would feed the loop it exists to prevent'),
    'pluginData.shared.set': exemptCut('Shared plugin data is plugin bookkeeping, not canvas content the pairing promises to transfer.', 'as pluginData.set: sync writes no plugin data into the paired file at all'),
    'variables.createSet': surfaceCut('variable collections', 'CRY-157 excludes variables explicitly — the variable model is being reworked, and carrying half of it would bind two documents to a shape about to change'),
    'variables.set': surfaceCut('variable values', 'as variables.createSet: variables are out of scope for this spec'),
    'runtime.events': exemptCut('The event subscription is transport machinery used by sync itself, not document content.', 'a runtime port, not a document value. Sync subscribes to the host\'s own change events; there is nothing here for a page to carry'),
    'runtime.ui': exemptCut('The plugin panel is a sync control surface, not content of the paired file.', 'a runtime port: the plugin\'s own panel, which is not content of the paired file'),
    'runtime.notify': exemptCut('A host notification is transient interface state, not content of the paired file.', 'a runtime port: a toast on one host, not a value the other page holds'),
    'runtime.viewport': exemptCut('The viewport belongs to the person at each tool and moving it remotely would be interference.', 'a runtime port: where a person is looking. Moving the other designer\'s viewport is not sync, it is interference'),
    // TODO: Carry image bytes once there is a transfer for them. Until then an
    // image fill crosses with a hash the far side has never seen.
    'runtime.image': surfaceCut(
      'image bytes',
      "a runtime port for putting BYTES into a host's image registry, and the honest half of `node.imageFill` riding on `fills`: a hash means something only inside the host that minted it, so an image PAINT crosses and the picture behind it does not. CRY-157 builds no byte transfer, and inventing one here would be a feature rather than a boundary",
    ),
    'runtime.clientStorage': exemptCut('Client storage holds plugin-local bookkeeping, not content of the paired file.', 'a runtime port: per-plugin key/value storage, not document content'),
    'runtime.fonts': exemptCut('Font loading is a host runtime service; authored text and style references are accounted for separately.', 'a runtime port: which fonts the host can load, not a value the page holds'),
    'node.export.png': surfaceCut('PNG export', 'CRY-157 puts exports out of scope with the other non-canvas document data'),
    'node.export.jpg': surfaceCut('JPEG export', 'CRY-157 puts exports out of scope with the other non-canvas document data'),
    'node.export.svg': surfaceCut('SVG export', 'CRY-157 puts exports out of scope with the other non-canvas document data'),
    'node.export.pdf': surfaceCut('PDF export', 'CRY-157 puts exports out of scope with the other non-canvas document data'),
  }),
);

/** Legacy reason-only view used by the registry totality accounting. */
export const SYNC_CUT_CAPABILITIES: ReadonlyMap<string, string> = new Map(
  [...SYNC_CUT_CAPABILITY_DECISIONS].map(([method, decision]) => [method, decision.reason]),
);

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
  /**
   * Whether this pairing carries one change to the file's PAGES.
   *
   * Answered from {@link SYNC_PAGE_HOSTS} rather than from the registry — see
   * {@link SYNC_PAGE_STRUCTURE} for why the registry has no answer to give.
   */
  pages(change: SyncPageChange): CapabilityVerdict;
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
      // `Object.hasOwn` rather than a plain read, because one of these hosts is
      // a string a CLIENT chose: it arrives as `capabilityHost` on
      // `session.hello`, validated only as a bounded string. `row.hosts.constructor`
      // resolves to `Object` — not `UNAVAILABLE` — so a client declaring itself
      // `constructor` would pass EVERY capability in the registry and the
      // boundary would carry things neither end can write. A key the row does not
      // own is unavailable, which is what an absent one already meant.
      const refusing = options.hosts.find(
        (host) => !Object.hasOwn(row.hosts, host) || row.hosts[host] === UNAVAILABLE,
      );
      verdict = refusing === undefined ? CARRIED : { carried: false, method, host: refusing };
    }
    verdicts.set(method, verdict);
    return verdict;
  };

  const kind = (name: string): CapabilityVerdict => {
    // `Object.hasOwn` rather than the bare cast this used to be, and the cast is
    // the tell: `name` is a node's `kind` off the wire, so it is WIDER than this
    // table's own keys, and widening it walked `Object.prototype`. A kind of
    // `constructor` resolved to `Object` — not `undefined` — so the "no
    // translation" branch below was skipped, `SYNC_BUILDABLE_KINDS.has` then
    // (correctly) refused it, and the verdict travelled with a `Function` in its
    // `method` field. `describeVerdict` renders that onto the wire and onto the
    // designer's panel as "function Object() { [native code] } is not a
    // capability this build carries".
    const method = Object.hasOwn(SYNC_KIND_CAPABILITY, name)
      ? (SYNC_KIND_CAPABILITY[name as SyncNodeKind] as string)
      : undefined;
    // A kind with no translation is a kind the neutral read model has no word
    // for. It is cut under its own host word, which is what lets the message
    // name the element the designer is looking at.
    if (method === undefined) return { carried: false, method: `node.create.${name}`, host: null };
    // A kind the registry allows and neither end can BUILD. Cut here, once, at
    // pairing time — because the alternative is a create the wire refuses on
    // every pass for as long as the element is on the page, which is a resting
    // place rather than an answer. `host: null` says the same thing the
    // no-row case does: nothing about this build carries it.
    if (!SYNC_BUILDABLE_KINDS.has(name as SyncNodeKind)) return { carried: false, method, host: null };
    return verdictFor(method);
  };

  const property = (name: SyncProperty): CapabilityVerdict => verdictFor(SYNC_PROPERTY_CAPABILITY[name]);

  /**
   * A page change, answered from the two ports rather than from the registry.
   *
   * `host: null` on a refusal, deliberately, and it is the same claim
   * {@link SyncCapabilityBoundary.kind} makes for a kind nothing can build:
   * nothing about THIS BUILD carries it. `describeVerdict` turns that into "… is
   * not a capability this build carries", which is exactly true and is not a lie
   * about a registry cell that does not exist.
   */
  const pages = (change: SyncPageChange): CapabilityVerdict => {
    const row = SYNC_PAGE_STRUCTURE[change];
    const refusing = options.hosts.find((host) => !row.hosts.has(host));
    return refusing === undefined ? CARRIED : { carried: false, method: row.label, host: null };
  };

  return {
    hosts: options.hosts,
    kind,
    property,
    pages,
    structure: (change) => verdictFor(SYNC_STRUCTURE_CAPABILITY[change]),
    properties: SYNC_PROPERTIES.filter((name) => property(name).carried),
    constitutiveRefusals: SYNC_PROPERTIES.filter(
      (name) => SYNC_CONSTITUTIVE_PROPERTIES.has(name) && !property(name).carried,
    ),
    carriesProperty: (name) => property(name).carried,
    carriesKind: (name) => kind(name).carried,
  };
}

/**
 * One sentence a designer reads, saying that something did not cross.
 *
 * It names NEITHER the capability nor the host, and that is the point. A
 * verdict's `method` is a registry identifier — `node.radialGradientFill` — and
 * its `host` is a capability-host id; both are written for whoever maintains the
 * registry. This sentence reaches a Community installer who has never heard of
 * Crystal, through both panels, and review is explicit that a plugin must not
 * talk to end users through developer error messages.
 *
 * Nothing a designer can act on is lost, because every caller already names the
 * thing this is about — the element, the property, the page — right beside the
 * sentence. What goes is an identifier they could not have acted on.
 *
 * The two cases stay apart because they are acted on differently: one says this
 * pairing carries nothing of the sort at all, the other says one of the two
 * tools cannot. WHICH tool is deliberately unsaid — `host` names the refusing
 * capability host, which is either side depending on the verdict, so naming
 * "the paired file" would be wrong about half the time.
 *
 * The identifiers are not discarded, only unpublished: the verdict still
 * carries `method` and `host`, so anything reading the verdict rather than this
 * sentence — a test, a diagnostic, a developer surface — has them unchanged.
 * The prototype-key guard above is pinned on `verdict.method` for exactly that
 * reason, where it is a claim about the data rather than about prose.
 */
export function describeVerdict(verdict: Extract<CapabilityVerdict, { carried: false }>): string {
  return verdict.host === null
    ? 'this pairing has no way to carry it'
    : 'one of the two tools has no way to carry it';
}

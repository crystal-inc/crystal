/**
 * The HOST VOCABULARY: which word each design tool uses for a change to
 * something canvas sync carries.
 *
 * Its own module, apart from the mirror algorithm that consults it, because the
 * two change for different reasons and on different clocks. The algorithm moves
 * when what "our own echo" means moves; this table moves when a host renames a
 * field or a new client arrives speaking its own words. It also gives the guard
 * that keeps it honest a source file to mirror — see
 * `__tests__/observe/carriedPropertyAliases.test.ts` and its `.types.test.ts`
 * sibling, which together answer Figma's whole `NodeChangeProperty` union.
 */

import type { SyncProperty } from '../properties';

/**
 * Host words that mean a property sync carries.
 *
 * Mostly the property's own name, because both hosts the SDK targets call it
 * that. Two groups of exception are worth stating: a design tool reports a
 * placement change on the node's `relativeTransform` rather than on `x`, and it
 * reports a corner change under whichever corner moved. A client that only knew
 * the neutral word would read nothing and go silent on exactly the edits this
 * feature exists to carry.
 *
 * ## How this stays honest
 *
 * A hand-kept table of host words is the second list this project's rules
 * forbid, and it had already drifted: five words Figma really emits
 * (`strokeCap` and the four per-side weights, one of which carries Figma's own
 * typo `stokeTopWeight`) were absent, so those edits never travelled.
 *
 * It cannot be DERIVED here — `NodeChangeProperty` is a TypeScript type with no
 * runtime value, and this package deliberately imports no host SDK, which is
 * what lets everything below be a table test over literals. So the guard is a
 * test instead: `__tests__/observe/carriedPropertyAliases.test.ts` holds an
 * exhaustive `Record<NodeChangeProperty, …>`, which stops compiling when the
 * typings gain a word, and asserts against this table both ways.
 *
 * ## Words no Figma emits
 *
 * `absoluteTransform`, `size`, `textData` and `variantProperties` are not
 * members of Figma's union, and neither are `mainComponent` and `overrides` —
 * whose comment used to claim a Figma behaviour Figma's own typings deny — nor
 * `layoutSizingHorizontal` / `layoutSizingVertical`, which figma's PROPERTY
 * surface has and its CHANGE vocabulary spells `*AxisSizingMode`. They
 * are kept rather than deleted because the cost is asymmetric: a word no host
 * emits never fires and costs one map lookup, while removing a word a host DOES
 * emit loses that edit silently, and this typings file is not so trustworthy a
 * source (see its typo) that it should decide a deletion on its own. The test
 * pins the partition, so the set cannot grow unnoticed.
 */
export const CARRIED_PROPERTY_ALIASES: ReadonlyMap<string, SyncProperty> = new Map(
  Object.entries({
    x: 'x',
    y: 'y',
    relativeTransform: 'x',
    absoluteTransform: 'x',
    width: 'width',
    height: 'height',
    size: 'width',
    rotation: 'rotation',
    name: 'name',
    opacity: 'opacity',
    visible: 'visible',
    locked: 'locked',
    blendMode: 'blendMode',
    cornerRadius: 'cornerRadius',
    topLeftRadius: 'cornerRadius',
    topRightRadius: 'cornerRadius',
    bottomLeftRadius: 'cornerRadius',
    bottomRightRadius: 'cornerRadius',
    fills: 'fills',
    strokes: 'strokes',
    strokeWeight: 'strokes',
    strokeAlign: 'strokes',
    dashPattern: 'strokes',
    // The neutral stroke carries a dash cap and a per-side width, and figma
    // announces both under their own words. All five were missing, so restyling a
    // dashed end or a single border side never crossed. `stokeTopWeight` is
    // spelled exactly as figma spells it in its own type — the typo is the wire.
    strokeCap: 'strokes',
    stokeTopWeight: 'strokes',
    strokeBottomWeight: 'strokes',
    strokeLeftWeight: 'strokes',
    strokeRightWeight: 'strokes',
    effects: 'effects',
    // The five the registry declared available and nothing carried until CRY-164.
    // Figma spells the clip toggle `clipsContent`; the rest it spells as we do.
    clipsContent: 'clipContent',
    constraints: 'constraints',
    layoutGrids: 'layoutGrids',
    // Auto layout is EIGHT figma words for one carried property, which is why this
    // table maps a word to a property rather than the other way round. What the
    // mapping decides is only whether an announcement is worth a READ; the re-read
    // then reports every carried property of the node, so a word landing on
    // `flexLayout` still gets `flexChild` compared as well.
    //
    // `layoutSizingHorizontal` / `layoutSizingVertical` are exactly why that
    // matters: figma announces a container's own sizing and its children's sizing
    // under the same two words, and the two are different carried properties. A
    // table that had to choose would lose one of them; this one only has to
    // trigger the read.
    layoutMode: 'flexLayout',
    // A container that WRAPS has no neutral reading at all — the neutral flex
    // model is one-dimensional — so a change to it changes whether this node's
    // layout can be carried, which is exactly a change worth reading.
    layoutWrap: 'flexLayout',
    primaryAxisAlignItems: 'flexLayout',
    counterAxisAlignItems: 'flexLayout',
    paddingTop: 'flexLayout',
    paddingRight: 'flexLayout',
    paddingBottom: 'flexLayout',
    paddingLeft: 'flexLayout',
    itemSpacing: 'flexLayout',
    itemReverseZIndex: 'flexLayout',
    // Figma's change vocabulary announces a CONTAINER's sizing under the older
    // `*AxisSizingMode` words rather than under `layoutSizing*`, which is not a
    // member of its union at all. Both are here: the first two are what figma
    // actually emits, and the second two are kept for a client whose host names
    // them, on the same asymmetric-cost argument as the header's other never-
    // firing words.
    primaryAxisSizingMode: 'flexLayout',
    counterAxisSizingMode: 'flexLayout',
    layoutSizingHorizontal: 'flexLayout',
    layoutSizingVertical: 'flexLayout',
    layoutGrow: 'flexChild',
    layoutAlign: 'flexChild',
    layoutPositioning: 'flexChild',
    minWidth: 'flexChild',
    maxWidth: 'flexChild',
    minHeight: 'flexChild',
    maxHeight: 'flexChild',
    characters: 'characters',
    textData: 'characters',
    // A sticky's text sublayer changes under `text`. Mapped because a re-read
    // that compares equal costs nothing, while a missed one loses the edit.
    text: 'characters',
    // The component system. `isMask` is here for the same reason the others are:
    // the mirror has to notice the change to READ it, and what happens next — a
    // cut, a carry, a refusal — is the reconciler's decision and not this table's.
    isMask: 'isMask',
    variantProperties: 'variantProperties',
    componentProperties: 'componentProperties',
    // A typed-property change on an instance arrives as `componentProperties`,
    // which figma does emit. The other two are kept for a client whose host names
    // them; see the header for why a never-firing word is not worth deleting.
    mainComponent: 'componentProperties',
    overrides: 'componentProperties',
  } satisfies Record<string, SyncProperty>),
);

/**
 * Host words that mean a node moved in the tree rather than changed.
 *
 * Structure is not a property — it is what a place operation is about — so these
 * are answered by re-reading the node's parent and position, not by comparing a
 * value.
 *
 * Only `parent` is a member of Figma's `NodeChangeProperty`; the other three are
 * kept for the same reason as the never-firing words above, and the test that
 * guards {@link CARRIED_PROPERTY_ALIASES} guards this set beside it.
 */
export const STRUCTURAL_ALIASES: ReadonlySet<string> = new Set(['parent', 'order', 'index', 'childrenIds']);

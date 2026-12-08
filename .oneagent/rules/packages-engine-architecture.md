---
name: "@repo/engine architecture"
description: "Architecture and API docs for @repo/engine"
globs: "packages/engine/**"
applyTo: "packages/engine/**"
paths:
  - "packages/engine/**"
---

# @repo/engine

Document model for the design tool: nodes, the Yjs-backed `SceneGraph` and `TokenStore`, the canonical Token type registry, geometry, selection scopes, paths, layout, snapping, and value resolution. The consuming layers (`@repo/workspace`, `@repo/renderer`, `apps/web`) compose these pieces — nothing domain-specific lives above this package.

**Dependencies:** `@repo/paint`, `@repo/shared`, `yjs`, `jittered-fractional-indexing`, `expr-eval`, `polyclip-ts`, `rbush`.

## Entry points (subpath exports)

```
@repo/engine/nodes       — BaseNode, components, factory, clone, presets, typeConfig (per-type behavior),
                            text subsystem: `textSchema`, PM commands (toggleBold/Italic/Underline/Strike, setTextAlign),
                            mark ops (applyMarkToYFragment, applyParagraphAttrToYFragment, findActiveMark)
@repo/engine/scene       — SceneGraph + queries (hierarchy, traversal, componentHelpers)
@repo/engine/geometry    — Point, Bounds, transforms, coordinates, resize/rotate/scale
@repo/engine/selection   — selection scopes: resolveScopes, carrySubtrees, rotateScope,
                            resizeScope, applyScopeTransform, applySelectionTransform,
                            ScopeSelectionBox, snapAnchorDelta, snapResizeCorrection
@repo/engine/operations  — higher-level atomic scene mutations (wrap, unwrap, absorb, move-preserving-world-pos)
@repo/engine/paths       — bezier paths (boolean ops, smoothing, conversion)
@repo/engine/snapping    — snap targets + snap computation
@repo/engine/layout      — current Flex auto-layout contract, canonicalizer, solver, and layout-box helpers
@repo/engine/tokens      — TokenStore + Token type registry + Property contracts +
                            types + resolver + binding + import/export
@repo/engine/html-export — HTML documents of a node subtree: serializeNodesToHtml, serializeTwin (live twin + patch),
                            twin bridge message parsers, collectNavigateClosure
@repo/engine/html-export/behavior — the export's pure behavior checks on their own (admitNodeBehavior,
                            behaviorCssRule, behaviorParamsRule, behaviorHtmlIsSafe), for a writer that
                            reports what the export would refuse without serializing a document
@repo/engine/serialization — canonical scene snapshot + resource bundle codecs (canonical JSON / hashing comes from `@repo/shared`)
@repo/engine/history     — store-agnostic history steps (property / lifecycle / text) + the
                            HistoryTarget port, and the Yjs recorder / target implementing them
@repo/engine/programs    — the file-level program definition registry (ProgramRegistry,
                            YjsProgramRegistry over the `programs` root, CompactProgramRegistry
                            over `program` entities, programSourceHash, ProgramDefinitionError)
@repo/engine/compact     — the compact store's client core (S4, behind a flag): CompactDocument
                            (committed + pending), CompactSceneGraph, native history, token mirror
@repo/engine/testing     — factories for standalone scene graph / token store (tests only)
```

No top-level barrel — always import from a subpath.

## Folder layout

```
src/
├── crdt/                  — Yjs plumbing shared by scene + tokens (internal)
│   ├── transact.ts        — transact() helper + LocalOrigin types
│   ├── FractionalIndex.ts — jittered-fractional-indexing wrapper
│   ├── yjsHistory.ts      — Yjs transaction → history steps; inverting them on a Y.Doc
│   └── observerDispatch.ts — safeCall/safeEmit helpers for observer fan-out
├── nodes/                 — BaseNode + components + factory + per-type behavior
│   ├── types.ts               — NodeType union, component interfaces, BaseNode
│   ├── aliases.ts             — type-narrowed aliases (FrameNode, RectNode, …)
│   ├── factory.ts             — createNode, createImageNode
│   ├── clone.ts               — cloneNode, clonePaint
│   ├── guards.ts              — hasComponent (the only generic runtime guard)
│   ├── radialShape.ts          — polygon/star component and authoring validation
│   ├── behavior.ts            — BehaviorComponent/BehaviorEntry, entry validation, createBehaviorEntry, per-node limits
│   └── typeConfig/            — declarative per-type + per-component behavior
│       ├── types.ts               — NodeTypeDefinition behavior groups + ComponentConfig
│       ├── baseDefinition.ts      — inherited behavior and component-config baselines
│       ├── defaultComponents.ts   — fresh optional-component factories
│       ├── nodeDefinitions.ts     — exhaustive NODE_TYPE_DEFINITIONS registry
│       ├── creationPropertyTypes.ts — typed creation content/property-memory maps
│       ├── componentRegistry.ts   — COMPONENT_CONFIG (per component key, data-carriers share DEFAULT ref, behavioral entries spread + override) + precomputed indices (INERT_COMPONENTS, PARENT_RESTRICTING_COMPONENTS, COMPONENTS_WITH_VALIDATORS)
│       └── accessors.ts           — focused defaults / creation / wrapping / behavior accessors + derived predicates
├── scene/                 — SceneGraph + LocalScene + queries
│   ├── SceneGraph.ts          — CRDT-backed graph; CRUD + subscriptions
│   ├── SceneGraphLike.ts      — structural read-only interface
│   ├── LocalScene.ts          — ephemeral overlay primitive (5 mechanics:
│   │                              addNode, reparent, override, hide, reorder)
│   │                              that lets consumers draw preview content
│   │                              over the committed SceneGraph WITHOUT
│   │                              ever mutating it
│   ├── NodeLifecycleHooks.ts  — per-graph hook contract (index maintenance)
│   ├── shadow.ts              — POJO rebuild from Y.Map with structural sharing
│   ├── keys.ts                — Y.Map key constants (sys:*, transform:*, fills, …)
│   ├── componentHelpers.ts    — resolveChildrenIds, deepCloneSubtree, …
│   ├── hierarchy.ts           — findFrameAtPoint, findDropTargetContainer, resolveDropPoint
│   ├── shapeHit.ts            — nodeHitContour: THE contour a node draws, or null;
│   │                              nodeShapeDistance: how far a world point is from
│   │                              the shape a node DRAWS, not from its box;
│   │                              nodeClipContainsPoint: the stroke-free painted
│   │                              contour gate used by clip traversal;
│   │                              nodeBoxDistance / onNodeOutlineBand: the box rule
│   │                              and a slice's band, in the node's OWN space;
│   │                              distanceToPlacedBox: the bare measurement used by
│   │                              nodeBoxDistance
│   ├── traversal.ts           — hitTest, nodeHitDistance, EffectiveNodeBox
│   ├── contentBounds.ts       — getVisibleContentBounds: everything a page paints
│   └── primaryContent.ts      — getPrimaryContent: the page's main content cluster
├── tokens/                — the whole Token domain: registry + store
│   ├── TokenDomain.ts         — public create / prepare / types / forProperty facade
│   ├── registry.ts            — stable 18-type catalog and declarative definitions
│   ├── registryCompiler.ts    — registry invariants and authored-value validation
│   ├── registryTypes.ts       — what the REGISTRY adds: authoring/value schemas, drafts, results
│   ├── typeCompatibility.ts   — when a reference of one Token type satisfies another
│   ├── propertyContracts.ts   — canonical Property target resolution kinds
│   ├── preparePropertySource.ts — pure direct atomic Property-source preparation into canonical edit intents
│   ├── tokenStoreCodec.ts     — canonical native whole-store import/export
│   ├── standardTokenStoreCodec.ts — DTCG-compatible whole-store import/export
│   ├── standardTypeNames.ts   — THE alias table: foreign `$type` spellings (Tokens Studio / Penpot / DTCG) → our types, plus conversions and retired concepts
│   ├── TokenStore.ts          — CRDT-backed Token store
│   ├── TokenThemeStore.ts     — the Token Theme / Group policy API over it
│   ├── keys.ts, shadow.ts     — Yjs key constants + POJO rebuild
│   ├── types.ts               — Token, TokenValue, PrimitiveTokenValue<T>, CompositeTokenValue<T>, ColorModifier, TokenTheme, TokenThemeGroup, …
│   ├── helpers.ts             — getDefaultTokenValue, isCompositeType, DIMENSION_SUBTYPES (runtime helpers split from types.ts)
│   ├── predicates.ts          — hasSource / hasParts / isMultiShadow type guards
│   ├── walk.ts                — forEachSource / mapSources tree traversal over token values
│   ├── resolution/            — resolveTokenValue, resolveFromContext, expressions, modifiers, composites, units (rem/em → px), context
│   ├── source/                — source-as-string AST (parseSource, literalParsers, evalSource, refPatterns + references, hardenedParser, compositePartTypes)
│   ├── binding/               — BindingTarget + canBindToken + writeResolvedValue + textFields (TEXT_FIELD_SCHEMA single source of truth) + collection
│   ├── serialization/         — valueCodec (per-value DTCG ↔ internal) + dtcgProjection (read-only DTCG JSON view of one Set) + COLOR_MODIFY_EXTENSION_KEY
│   ├── rename.ts              — rewriteRefsInTokenValue / rewriteExpression + RemapReport
│   ├── apply.ts               — defaultTargetsForToken / compatibleTargetsForToken (single source of truth for left-click apply fan-out)
│   ├── usage.ts, validation.ts, narrowing.ts
│   └── index.ts               — the one public subpath surface
├── selection/             — one affine per selection scope, per gesture frame
│   ├── types.ts               — Scope, ScopeMember, CarriedMember, ScopePlacement, ScopeSelectionBox
│   ├── measured.ts            — SELECTION_ROTATION_SNAP_DEGREES (15), SELECTION_ORIENTATION_EPSILON_DEG (1e-9)
│   ├── resolveScopes.ts       — the ONLY graph read: selection → frozen Scope[]
│   ├── carrySubtrees.ts       — the other graph read: add each member's subtree as carried
│   ├── rotateScope.ts         — rigid turn about the scope's pivot
│   ├── resizeScope.ts         — scale about a named anchor, in the handle box's frame
│   ├── applyScopeTransform.ts — ONE scope's matrix → per-member transform patches
│   ├── applySelectionTransform.ts — a selection's placements → one patch map
│   ├── snapResizeCorrection.ts — where the matrices land vs. nearby targets → a correction
│   ├── isSingleElementSelection.ts — shared whole-selection cardinality predicate for chrome
│   ├── snapAnchorDelta.ts     — Shift: snap the ANCHOR's resulting orientation
│   └── memberCorners.ts       — internal: the one outline derivation
├── operations/            — atomic scene mutations (positional args, raw returns)
│   ├── moveNode.ts            — moveNodePreservingWorldPosition
│   ├── wrapInContainer.ts     — wrapInContainer (frame or section wrapper)
│   ├── unwrapContainer.ts     — unwrapContainer (promote children, remove node)
│   ├── absorbOverlappingNodes.ts — absorbOverlappingNodes, maybeAbsorbAfterPlace
│   ├── convertNodeType.ts     — convertNodeType, canConvertNodeType (in-place type flip)
│   ├── duplicateNodes.ts      — prepareDuplicateForest → PreparedDuplicateForest
│   │                            (roots / nodeIds / project / materialize): one
│   │                            all-or-nothing forest of copies, prepared once and
│   │                            then previewed or written (variant → instance,
│   │                            else deep clone)
│   ├── insertAtWorldPoint.ts  — insertAtWorldPoint (uses resolveDropPoint internally)
│   ├── insertionPointAfter.ts — insertionPointsAfter / insertionPointAfter: the
│   │                            (parent, index) that puts each new node directly
│   │                            after its anchor (z-order above, next in a flow)
│   ├── alignNodes.ts          — alignNodes (start / center / end on either axis)
│   └── distributeNodes.ts     — distributeNodes (equal spacing on either axis)
├── compact/               — the compact document model's client core (see "Compact store")
│   ├── CompactDocument.ts      — committed CompactDocumentState + pending overlay, transactions,
│   │                             outbox, acknowledge / reject / applyRemote, page index, publication
│   ├── CompactSceneGraph.ts    — the SceneGraph contract for one page over a CompactDocument
│   ├── CompactTextBodies.ts    — one Y.Doc per text node; its updates are the node's `text` ops
│   ├── compactHistory.ts       — DocumentChange → HistoryStep[], and the native HistoryTarget
│   ├── CompactTokenMirror.ts   — the unchanged TokenStore over the compact token entities
│   ├── nodeCodec.ts            — compact property schema of a node; Y.Map → props (migration codec)
│   └── nodeViews.ts            — Y.Map-shaped read / recording-write views for the engine's node codec
├── programs/              — the file-level program definition registry
│   ├── ProgramRegistry.ts      — ProgramRegistry port, ProgramDefinitionError, programSourceHash,
│   │                             YjsProgramRegistry over the `programs` root (invalid records read as absent)
│   ├── CompactProgramRegistry.ts — the same over compact `program` entities (remove = tombstone)
│   └── index.ts                — the `@repo/engine/programs` subpath surface
├── serialization/         — portable, content-hashed projections of a scene
│   ├── nativeSceneSnapshot.ts      — encode / parse / decode NativeSceneSnapshotV4 (+ canonicalize + hash)
│   ├── nativeSceneSnapshotTypes.ts — closed pure-data counterpart of NodeComponents + the locked limits
│   ├── nativeSceneResources.ts     — NativeSceneResourceBundleV2 (fonts, images, Token Sets/Token Themes/Token Theme Groups)
│   └── nativeScene*Validation.ts   — total validators: components, text, tokens, references, limits
│                                     (canonicalization / hashing: `canonicalJsonStringify` +
│                                      `hashCanonicalJsonValue` from `@repo/shared`)
├── html-export/           — HTML documents of a subtree (see "HTML export" below)
│   ├── serialize.ts, emitLook.ts, emitBehavior.ts — markup, look rules, behavior admission + guards
│   ├── navigateClosure.ts      — collectNavigateClosure
│   ├── twin/                   — serializeTwin, TwinPatch, bridge message parsers
│   └── runtime/                — in-page runtime: behavior bindings, crystal API, keyed morph, host adapters
├── geometry/, layout/, paths/, snapping/
│   └── cornerKernel.ts    — the ONE rounded / smoothed corner construction,
│                            at any interior angle, shared by rectangles and
│                            radial shapes (see "The corner kernel" below)
├── utils/                 — deepClone, shallowEqual, jsonEqual, assertNever, getOrCreateSet, env
├── testing.ts             — createTestNode, createStandaloneSceneGraph, createStandaloneTokenStore
└── index.ts               — barrel (re-exports the subpath exports)
```

## Node component model

Every shape is a `BaseNode` with a `components` bag. Two components are always present; others are attached per shape type.

```ts
interface BaseNode {
  id: string;
  type: NodeType; // 'frame' | 'rect' | 'ellipse' | 'text' | 'line' | 'arrow' | 'image' | 'path' | 'slice' | 'section'
  name: string;
  parentId: string | null;
  components: NodeComponents;
}

interface NodeComponents {
  // required
  transform: TransformComponent; // x, y, width, height, rotation
  appearance: AppearanceComponent; // opacity, visible, locked, blendMode

  // optional — attached per shape type
  fills?: FillComponent;
  strokes?: StrokeComponent;
  cornerRadius?: CornerRadiusComponent;
  cornerSmoothing?: CornerSmoothingComponent;
  children?: ChildrenComponent; // frames and sections — { clipContent, layout }; sections always have clipContent: false
  text?: TextComponent;
  points?: PointsComponent; // lines, arrows
  arrowheads?: ArrowheadComponent;
  image?: ImageComponent;
  effects?: EffectsComponent;
  path?: PathComponent;

  // component-system markers (flags on frames, not separate types)
  component?: ComponentComponent; // marks a variant
  componentSet?: ComponentSetComponent; // marks a set
  instance?: InstanceComponent; // read-only instance of a component

  // tokens
  valueSources?: ValueSourcesComponent; // { source, subField?, modifier? } per target — a binding is a source that is a pure reference
  themeOverrides?: TokenThemeOverridesComponent;

  // auto-layout
  layoutChild?: LayoutChildComponent; // per-child overrides when the parent has layout

  // behavior
  behavior?: BehaviorComponent; // per-node HTML behavior entries (css/js/html/navigate), inert data carrier
}
```

Detection via `hasComponent`:

```ts
hasComponent(node, 'fills'); // type-narrows to node with fills
hasComponent(node, 'componentSet'); // node is a component set
hasComponent(node, 'componentVariant'); // node is a variant inside a set
hasComponent(node, 'componentLayer'); // node has persistent logical identity
hasComponent(node, 'instance'); // read-only instance of a component
```

Type-narrowed aliases in `nodes/aliases.ts`: `FrameNode`, `RectNode`, `EllipseNode`, `TextNode`, `LineNode`, `ArrowNode`, `ImageNode`, `PathNode`, `SliceNode`, `SectionNode`. The `SceneNode` union covers all of them.

Factory: `createNode(type, init, options?)` returns a `BaseNode` with
definition-owned defaults. `init.transform` is an OPTIONAL partial merged over a
neutral `0, 0, 100 × 100, rotation 0`, so a caller supplies only the fields it
actually knows. Only OWN ENUMERABLE fields count as overrides — an inherited or
non-enumerable value is ignored rather than silently adopted from a prototype.
Whatever the merge produces is then validated as a complete transform: a
non-finite value, or a negative `width`/`height`, throws. `appearance` accepts a
partial merged with its defaults; all other supplied components are full
replacements. Production and geometry-sensitive callers still establish their own
geometry — the default is a floor that keeps the node valid, not a placement.
Tests whose geometry is irrelevant may instead import `createTestNode` from
`@repo/engine/testing`; it supplies the same neutral 100×100 transform and must
not be used by production code. `createImageNode(src, naturalW, naturalH, x, y,
maxSize)` handles async image creation.

### Behavior

`behavior` (`nodes/behavior.ts`) holds a node's HTML behavior entries — each a
`BehaviorEntry { id, kind, title, enabled, description?, params?, nodeRefs?, css?, js?, html?, navigate? }` that an
agent authors and the HTML twin renders. It is pure data: the canvas never
executes any of it, and `COMPONENT_CONFIG.behavior` is a plain data carrier (no
`inertContainer`, parenting, hit-test or hover effect). Every node type may carry it except
`slice`. `validateBehaviorEntry` checks one entry (`MAX_BEHAVIOR_CODE_BYTES` =
16 384 UTF-8 bytes per `css` / `js` / `html` field, `MAX_BEHAVIOR_TITLE_LENGTH` =
120). For the list, the component writer (`nodeWrites`) refuses more than 32
entries (`MAX_BEHAVIOR_ENTRIES_PER_NODE`) and the row helpers refuse duplicate
ids; the native snapshot validator enforces both again at its boundary. The
cap holds for one writer only: concurrent peers each adding entries under it
can merge into a node with more than 32 rows. Reads do not cap; HTML export
emits the first 32 and warns `behavior-limit-exceeded`.
`createBehaviorEntry` mints an entry with a fresh id.

`nodeRefs` declares structural node references by a safe named alias (at most
160 aliases, each up to32 characters, nonempty node IDs up to256). Strict
boundaries reject malformed records, accessors and symbols. Clone owns a new
record, and duplicate/clipboard reference rewriting follows copied targets
across the whole forest while external targets stay unchanged. JavaScript,
CSS and HTML remain opaque; IDs embedded in code are never rewritten.

An entry may also carry a plain-language `description` (trimmed, 1..500
characters, `MAX_BEHAVIOR_DESCRIPTION_LENGTH`) and up to 8 agent-authored
`params` (`MAX_BEHAVIOR_PARAMS`), each a `BehaviorParam` `{ key, label, type,
value, … }` of type `number` (`unit` one of `px ms s % deg ''`, optional
`min` / `max` / `step`), `color` (`#RRGGBB` / `#RRGGBBAA`), `select`
(`options`, 1..12, `value` one of them) or `toggle`. A `key` is a lowercase
slug (`BEHAVIOR_PARAM_KEY_PATTERN`, at most 32 characters) so it is safe as the
CSS custom property `--<key>`; a select option matches
`BEHAVIOR_SELECT_OPTION_PATTERN` and its parentheses must balance, so it can be
emitted verbatim as a CSS value. Neither field ever costs the entry: an invalid
description and each invalid param are dropped on their own, a repeated key or
a param past the cap is dropped, and a number outside its `min` / `max` is
clamped. `repairBehaviorEntry` returns the entry together with every such
repair — what a strict boundary refuses (the native snapshot validator, strict
`.crystal` parse) and a lenient one reports — and `validateBehaviorEntry` is its
entry alone. `diagnoseBehaviorEntry` is the same check answering WHY an entry
must be dropped (`unknown key "trigger"`, `enabled must be true or false`,
`css is 17210 bytes (max 16384)`, …), so a lenient reader can say it.
`validateBehaviorParam` checks one param; `behaviorParamCssValue`
and `behaviorParamValues` are the CSS value and the typed script value a param
exports.

In Yjs each entry is its OWN keyed row — `behavior:row:<id>` plus a fractional
`behavior:order:<id>`, ids `encodeURIComponent`-encoded, under a
`behavior:present` marker — rather than one array value, so concurrent edits to
DIFFERENT entries merge instead of one overwriting the other. An entry's
`description` and `params` live inside its row, so a param edit rewrites that
one row. An empty list
(`{ entries: [] }`) means no component: it is stored as absent, and a client
older than the component reads the keys as absent too. `cloneNode` gives every
copied entry a fresh id (and its own copy of every param); an instance occurrence keeps the source's entries and
their ids. The property target is `componentFieldTarget('behavior', ['entries'])`
behind the `'behavior'` edit capability, which is read-only on instance layers.
`navigate.frameId` is a SOFT reference: nothing removes or rewrites it when the
target frame goes away, so a reader must tolerate a missing frame.

`deepCloneForest` shares one identity and reference map across disjoint copied
subtrees; `deepCloneSubtree` is the one-root case. Each returned root is detached.

`CornerRadius` is the engine-domain alias for `CornerValue<number>`. Structural
corner operations are owned by `@repo/shared`; the engine stores the value and
owns only scene and geometry semantics.

## SceneGraph

The `SceneGraph` class in `scene/SceneGraph.ts` is a CRDT adapter over a `Y.Map<nodeId, Y.Map<key, value>>`.

**Parent-link model.** Hierarchy is stored exclusively as each node's `sys:parentId` + `sys:index` (fractional). The graph maintains a live `byParent` index and exposes it through `graph.getChildIds(parentId)` — cached, sorted, reference-stable. There is **no denormalized child list** on the parent: the `ChildrenComponent` only holds `clipContent` and an optional auto-layout config. This keeps the CRDT shape minimal and rules out a class of sync bugs where a cached child list could drift from the authoritative parent-link index.

**Concurrent hierarchy.** Parent links are CRDT intent; concurrent moves can
merge into a cycle, and a parent can be missing after deletion or before its
arrival. Every graph read, including live transaction reads, exposes the same
deterministic rooted forest: missing, non-string and self parents become roots,
and the lexicographically smallest node id in each cycle loses its outgoing
parent edge. The graph never writes a repair into Yjs. A raw link becomes
effective again when its parent arrives or the cycle is broken, including by
Undo. Indirect changes invalidate the child index, subscriptions and dirty
journal just like authored reparenting. Stored transforms keep their local
values and are interpreted under the effective parent. Parenting admission
policies remain caller-owned. Projection runs at hydration and structural
observer boundaries; transform-only batches preserve the existing hot path.

```ts
// construction — production callers go through `@repo/workspace`. Tests use:
import { createStandaloneSceneGraph } from '@repo/engine/testing';

const graph = createStandaloneSceneGraph();

// CRUD
graph.addNode(node, parentId?, index?)
graph.removeNode(id)                         // recursive — descendants go too
graph.removeNodeOnly(id)                     // deletes this node's Y.Map entry only; does NOT traverse descendants
graph.moveNode(id, newParentId, index?)
graph.reorderChildren(parentId, newOrder)
graph.updateNode(id, { name })
graph.updateComponent(id, 'transform', { x: 50 })
graph.removeComponent(id, key)               // only OptionalComponentKey

// Collection items (fills / strokes / effects) — addressed by referenceId
graph.insertCollectionItem(id, 'fills', item, index?)   // → the id it was stored under
graph.updateCollectionItem(id, 'fills', itemId, partial)
graph.removeCollectionItem(id, 'fills', itemId)
graph.clearCollectionItemField(id, 'fills', itemId, field)
graph.getCollectionItem(id, 'fills', itemId)           // live (same-transaction) read
graph.ensureCollectionItemId(id, 'fills', index, preferredId?) // view position → id

// Reads
graph.getNode(id)             // BaseNode | undefined
graph.getParent(id)           // BaseNode | null
graph.getChildren(id)         // BaseNode[]
graph.getChildIds(parentId)   // readonly string[] — reference-stable, sorted by sys:index
graph.getAncestors(id)        // BaseNode[] (up to root)
graph.getDescendants(id)      // BaseNode[] (recursive)
graph.getRootIds()            // readonly string[] — equivalent to getChildIds(null)
graph.getAllNodes()           // ReadonlyMap<string, BaseNode>
graph.getVersion()            // number (bumps on every batch)
graph.getRecentNodeChanges()  // atomically drains changed ids and their metadata
graph.createChangeReader()    // independent pending delivery for each view; dispose on close

// Lifecycle / subscription
graph.subscribeNode(id, cb)
graph.subscribeChildren(parentId, cb)
graph.subscribeStructure(cb)       // root adds/removes
graph.subscribeAll(cb)             // any batch
graph.setHooks(hooks)              // NodeLifecycleHooks — index maintenance
graph.destroy()
```

**Collection item identity.** A fill, stroke or effect is addressed by its
`referenceId`, never by its sorted position: a position is one replica's view,
and names a neighbour once a peer inserts or removes a sibling. Every item the
graph writes carries an id — node creation, insert and replace keep an item's
own id and name the item when it has none or repeats a sibling's. A new node's
items are named by position (`fill-0`, `stroke-1`, …), so building the same
node twice builds the same document; insert and replace into an existing
collection mint a fresh `generateId`, so a newcomer never inherits the identity
of the item that used to sit at its position. No write changes or clears an id. Documents persisted before ids
were mandatory hold rows without one; they read exactly as stored (no id is
invented on read) and are stamped on their first write, through
`ensureCollectionItemId`, the one positional entry point: it resolves the
position a caller's view shows to an id, stamping a legacy row with the
caller's `preferredId` or, without one, an id derived from the row's own CRDT
identity, so replicas that first touch the same row concurrently agree.

Concurrent parent intent is projected into a rooted forest without CRDT repair
writes: missing, self and invalid parents become roots, and the lexically smallest
node's outgoing edge is cut in each cycle. Fresh additions under an existing
canonical parent skip full-forest projection; orphan arrivals, cycles, deletion,
recreation and reparenting still reproject the affected forest deterministically.

**Reads inside a transaction.** Every write through the `SceneGraph` API is
recorded in the open transaction's `SceneTransaction` (`scene/SceneTransaction.ts`):
created/removed nodes, written components, raw placements and collection rows by
id. A read in the same transaction answers from the committed shadow plus that
overlay, re-decoding only pending nodes; untouched nodes are the committed
objects themselves. A transaction the engine did not open (Undo/Redo, an applied
update, a ProseMirror binding), one queued behind an unpublished transaction, or
an incomplete shadow falls back to decoding the store directly. A writer that
changes a node outside the API inside an engine transaction declares it with
`noteComponentWrite(nodeId, component)`; an in-place text body edit needs no
note. `crdt/yjsTransactions.ts` is the only module that reads Yjs's private
transaction state.

`SceneGraphLike` in `scene/SceneGraphLike.ts` is a structural interface — geometry/snapping/hit-testing functions accept any object that satisfies it. `getRecentNodeChanges()` is its polling journal boundary.

**Coherent change journal.** `getRecentNodeChanges()` returns a `ReadonlyMap<nodeId, RecentNodeChange>` containing every changed id plus its touched component keys and transform-position precision. Changes accumulate across observer batches; reading detaches the complete journal and clears the next polling batch. Missing `touched` means a full update (structural or unclassified changes), and a full update dominates later incremental edits until drained. A non-position transform write revokes position-only precision for that accumulated row. Detached journals remain unchanged by later writes or teardown.

**Independent view delivery.** `createChangeReader()` gives each long-lived consumer its own pending journal, seeded at current content and disposed on rebind or close. Each `DirtyTracker` reads its own journal once and passes the collected changes to its renderer; consumers behind that tracker use those dirty flags. `getRecentNodeChanges()` remains the single-consumer fallback drain. A rejected observer can revoke precision without advancing the graph version; `hasCompleteShadowProjection()` exposes that completeness check.

### Observer pipeline

`SceneGraph` attaches one `observeDeep` on the `yNodes` map. Each batch goes through five named phases:

1. **scanEvents** — build an `ObserverBatch` with unified `nodeChanges` rows with an operation (`'added' | 'removed' | 'recreated' | 'touched'`), touched component keys and position precision, and `parentsAffected` / `parentsWithReorder` sets.
2. **applyShadowChanges** — rebuild POJO shadows. Structural sharing: unchanged component slots are reused by reference from the previous shadow, so `Object.is` comparisons stay cheap.
3. **invalidateCaches** — drop `getAllNodes()` cache + per-parent `sortedChildrenCache` entries.
4. **fireHooks** — run `onNodeRemoved` BEFORE `onNodeAdded` for `recreated` nodes so index-keeping hooks don't retrack-then-untrack the fresh bindings.
5. **fanOut** — notify node / children / structure / all subscribers. Each callback wrapped in `safeCall` so a throwing subscriber doesn't break the batch.

Re-entrance is asserted in dev — hooks must not synchronously mutate the graph. Defer with `queueMicrotask()` if you must.

`subscribeAll(cb, { causal: true })` opts into the engine's semantic change
vocabulary (`scene/changeFacts.ts`), so no consumer interprets a Yjs key, event
path or transaction origin:

- **facts** name what changed, in write order: `node` (added / replaced /
  removed), `placement` (`parent` and/or `order` — one fact for the composite
  placement and the legacy parent/index pair written beside it), `field`
  (`component` + `field`, or `field: null` for a component stored as one value;
  `replaced` = set as a whole vs. edited in place), `collection` (fills /
  strokes / effects; `replaced` vs. items edited), `textBody` (`replaced`, or
  `content` inserted/removed plus the changed mark / block-attribute `formats`)
  and `meta` (name / type / other identity).
- **source** is a `SceneChangeSource` — `local-authored`, `local-undo`,
  `local-derived`, `remote`, `agent` or `bootstrap` — produced by the
  classifier the owning document installs with `setChangeSourceClassifier`. A
  standalone graph classifies its own writes (its constructor origin) as
  `local-authored`, other local writes as `local-derived` and received updates
  as `remote`. The source object is handed back to the document that
  classified it (e.g. for a publication permit), never inspected.

Facts carry no values or content and are copied synchronously, before shadow
rebuild or any subscriber, so they are safe to retain. Ordinary callbacks and
recent-change drain contracts remain unchanged. Renderer consumers retain only
bounded current parent/inset snapshots to attribute surviving-container
changes; deleted-node facts do not require retaining Yjs history.

## Compact store (`@repo/engine/compact`)

The client side of the compact document model (`@repo/document-ops`, plan
stage S4). `WorkspaceDoc` runs on it behind a flag (`backend: 'compact'`, see
the `@repo/workspace` README); production defaults to the Yjs `SceneGraph`.

**`CompactDocument`** holds the committed, server-ordered `CompactDocumentState`
plus a PENDING overlay of this client's unacknowledged batches; every read
answers the effective state (committed + pending + the open transaction).
`transact(origin, fn)` groups writes (`create` / `set` / `tombstone` /
`untombstone` / `text`); each write is applied to the overlay at once, and the
outermost transaction becomes ONE `ClientBatch` for the `CompactOutbox`. Server
answers: `acknowledge(opId, seq)` replays the batch into the committed state;
`reject(opId, rejection)` drops it, re-derives the overlay from the batches that
remain and publishes what that changed (a body whose pending update was
refused is rebuilt — its fragment identity changes); `applyRemote(batch)` replays
another client's batch (its own echo is an acknowledgement), and keys this
client still has pending stay masked, because its own write will be sequenced
later and win. Every committed change — local, acknowledged, rejected, remote —
is published as one `DocumentChange` to scene listeners (graphs, the token
mirror) and then to after-listeners (history recorders).
`CompactDocument.fromSnapshot(bytes)` opens a CDS2 snapshot LAZILY: pages are
decoded by `loadPage` (a page graph loads its own page).

Liveness is the entity's OWN tombstone: a node whose parent is tombstoned stays
live and reads as a root of its page, exactly as the Yjs graph projects an
orphan (the server's owner-chain rule refuses writes into it).

**`CompactSceneGraph`** is one page's graph: the `SceneGraphLike` surface plus
everything `SceneGraph` offers its consumers — subscriptions (node / nodes /
children / structure / all, causal facts with `SceneChangeSource`), the
recent-change journal and change readers, lifecycle hooks, version counters,
read-your-own-writes inside a batch (the graph replays the document's write
journal: incremental child lists for valid writes, a full projection otherwise)
and the rooted-forest projection of hierarchy. It owns no codec of its own:
reads run `rebuildShadow` over a Y.Map-shaped view of the effective properties
(nested members as plain stand-ins, the body as an `ExternalTextBody`), writes
run `nodeWrites.ts` / `collectionItems.ts` against a recording view that
materializes a touched nested member into a scratch Y.Doc and diffs it back,
and `addNode` builds the node with `buildNodeYMap` and converts it with the
migration codec (`compactPropsOfYNode`). A page membership is the placement
chain: one write moves a root and its subtree to another page's graph.

**Host integration** (used by `@repo/workspace`'s compact-backed
`WorkspaceDoc`): `setLocalWriteGuard(fn)` runs a permission check before an
outermost LOCAL transaction (never for server answers or a body document's own
change); `holdOutbound()` keeps local batches back until released and then
sends them coalesced in order (one user action, one batch, split only at the op
limit); `subscribeLedger` reports the pending list after every change and every
batch that entered the committed state, for a durable copy;
`restorePending(batches)` / `replayCommitted(entries)` rebuild a document from
such a copy before anything reads it; `revision` is a fold of the committed
batches' op ids continued over the pending ones (an acknowledgement does not
move it); `loadAllPages()` decodes a lazily opened snapshot entirely.

**Text bodies** (`CompactTextBodies`) are one Y.Doc per text node with the same
semantics as `TextBodyStore`, minus the carrier: the body's updates ARE the
node's `text` ops; local edits (verbs, the editor binding, history reverts)
become ops in the open document transaction; remote ops integrate into an open
body. `text:body = true` marks the component's presence.

**History** (`compactHistory.ts`) reports the same entity shape the Yjs
recorder does, so `HistoryManager` drives undo with the same granularity:
`[kind, id]` with its compact properties, a collection row as the child entity
`[kind, id, '<c>:item:<id>']` whose properties are its fields, and a body as
`[kind, id, 'text:body']` with text steps. An incarnation is the store's
incarnation number; removing sets the tombstone, restoring clears it and writes
back the properties the entity had when it was removed (parents first, placed
before untombstoning, because the server restores only under a live owner).

**Tokens** (`CompactTokenMirror`) keep the existing `TokenStore` unchanged over a
private Yjs mirror of the token entities: its local writes become compact ops
under the TokenStore's origin, and compact changes (remote, rejected, undo) are
applied back, diffed. Porting the TokenStore onto entity reads is the follow-up.

**Differential coverage** (`@repo/workspace`
`__tests__/compact/invariants/`): random sequences — structure, components,
collections, value sources, text bodies, batches, remote edits from a second
peer with partial and full syncs through an in-memory server, undo / redo
through `HistoryManager` — run against the Yjs `SceneGraph` and this graph;
after every action both agree on every read of both peers (reads inside
batches too), the journal, every subscription and hook, the change facts and
their source, the version counters and the history depths. Documented
differences: a text body edited and removed in one entry is restored WITHOUT
the edit (Yjs restores the removed carrier with it); a receiving peer's body
facts are compared as "an edit" only, because a Yjs receiver reports an
unknown edit once a restore re-created the carrier while the compact body
still knows its content / formats; see the test header.

## LocalScene (overlay primitive)

`LocalScene` is a pure-TS projection that sits alongside the canonical `SceneGraph` and lets consumers draw preview content over the committed scene **without ever mutating it**. Each producer first acquires an owner-bound capability with `forOwner(owner)`; the root remains a read model and lifecycle owner. The renderer merges all active projections with the real scene on read.

Five orthogonal mechanics — each works on real ids, ghost ids, or both:

| Mechanic                              | Real source                                                                            | Ghost source                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `addGhost(ghost, parentId, index?)`   | n/a                                                                                    | creates an owner-bound projection-only node                       |
| `remove(id)`                          | release owner state                                                                    | cascade-delete ghost + its descendants                            |
| `reparent(id, ghostParentId, index?)` | claim recorded → renderer's merged view places the real under the ghost parent         | ghost's stored `parentId` rewritten in place                      |
| `overrideNode(id, patch)`             | patch lands in the owner's overrides map (rendered as merged with the real components) | patch deep-merged into the owner's ghost components               |
| `setHidden(realId, true)`             | skipped by renderer                                                                    | **REAL-only by design** (hiding a ghost is semantically `remove`) |
| `reorder(id, index)`                  | own index map (won't clobber a concurrent reparent)                                    | ghost's index entry updated                                       |

Plus:

- `OwnedLocalScene.clear()` — release only that owner's projection and invalidate the released capability.
- `LocalScene.releaseOwner(owner)` — root lifecycle teardown for one known owner.
- `subscribe(cb)` — emit revisioned owner/kind/affected-id changes; projectors can ignore their own output and invalidate narrowly.
- `handleRealNodeRemoved(realId)` — cleanup cascade when a real node disappears from `SceneGraph` (drops any claim/override/hide/reorder on it; cascade-removes ghosts parented under it).
- Root predicates + iterators (`hasGhost`, `isReparented`, `ghostIds`, `reparentedIds`, …) expose the merged projection for renderer introspection.
- `getEffectiveNodeMap()` — every effective node keyed by id, in `getEffectiveNodes()` order. It is a read-only layered view over the committed map (no copy) and reads only the nodes an owner hides, overrides or ghosts, so a whole-page read over a non-empty overlay does not pass every node through it.

`forOwner(owner, { role: 'derived-background' })` registers a lower-precedence
layer for private derived geometry. Registration survives empty-state pruning
until the capability is released; omitted options preserve its role and an
explicit conflicting role rejects. Normal owners retain first state-creating
write order. Excluding reads support `{ normalOnly: true }` so remote preview
conflict detection ignores background derivation. `overriddenIds` / `reparentedIds` take the
same option. `getSettledNode(id)` is the committed node with only
derived-background overrides applied — where derived geometry settles it,
without any preview — and is what the renderer's spatial index measures, so
pointing searches derived geometry through the index rather than linearly. `replaceOverride(id, patch)`
replaces one owner's complete sparse patch, removes it when empty, and avoids
notifications for equal patches; canonical catch-up can retain only unresolved
fields without clearing and reapplying the owner.

**Invariant**: `mainScene` is **never mutated** by LocalScene. Enforced by a property-based test in `__tests__/scene/invariants/local-scene.invariants.test.ts`.

The interpreter that walks a typed `Operation` and applies it to a `LocalScene` lives in `@repo/workspace/operations/applyOpToLocalScene` (not here — it consumes the `Operation` spec which is workspace-owned).

## TokenStore

CRDT-backed Token store adapter in `tokens/TokenStore.ts`. Mirrors the `SceneGraph` approach — six canonical top-level Y.Maps (`tokenSets`, `tokens`, `themes`, `themeGroups`, `activeThemes`, `tokenSetStatuses`) with per-record shallow Y.Maps. A Token is a flat entity in `tokens` (`TokenId → { setId, path, type, value, description? }`): Set membership is the `setId` property, so a move is one property write and concurrent moves converge on one Set. Documents written before that layout keep tokens nested in `tokenSets[setId].tokens`; they are read in place (never migrated on open), patched in place, and converted to a flat record on their first move. A flat record naming a removed Set is an invisible orphan; re-creating a Set under that id deletes it. Persisted keys use the Token / Token Theme vocabulary, and so does the status API: `TokenSetStatus` (`'enabled' | 'reference-only' | 'disabled'`) is the ONE spelling in memory, in the Y.Doc and on the wire, so no encode/decode pair sits between them.

```ts
// Tests:
import { createStandaloneTokenStore } from '@repo/engine/testing';
const store = createStandaloneTokenStore();

// Sets CRUD
store.addSet(set) / updateSet(id, partial) / removeSet(id);
store.getSet(id) / getSets() / getSetOrder();
store.reorderSets(exactPermutation); // structured result; invalid plans write nothing
store.getTokenSetStatus(id); // effective: the active Token Theme's union, else the fallback
store.getManualTokenSetStatus(id); // the persisted manual fallback alone
store.setTokenSetStatus(id, status); // assert a manual override — CLEARS active Token Themes
store.addSet(set, { status }); // seed a NEW Set's fallback — clears nothing

// Tokens inside a set
store.setToken(setId, tokenId, record);
store.removeToken(tokenId);
store.getToken(tokenId);
store.getTokenAtPath(setId, path);
store.renameToken(tokenId, expectedPath, newPath); // structured result

// Token Themes + Groups + active Token Themes
store.addTokenTheme(m) / updateTokenTheme(id, p) / removeTokenTheme(id);
store.addTokenThemeGroup(c) /
  updateTokenThemeGroup(id, p) /
  removeTokenThemeGroup(id);
store.setActiveTokenTheme(groupId, themeId);

// Resolution
store.getFlatContext(); // cached — global context
store.getContextWithOverrides({ [collectionId]: modeId }); // per-node scope
store.resolve(path); // convenience
```

Renaming a token across consumers (other tokens' refs + Property sources) isn't on the store. Workspace owns the atomic orchestration through `renameTokenWithConsumers` / `renameTokensWithConsumersBatch`, using the engine's pure reference-rewrite helpers and `RemapReport`.

### Token values: source-as-string AST

Every primitive token value is `{ type, source: string, modifier? }` — a single string holds the literal, the reference, or the arithmetic expression. `parseSource(source, type)` from `tokens/source/` returns a `ParsedSource` discriminant (`'literal' | 'reference' | 'expression'`) plus the parsed payload. Source strings mirror the DTCG ecosystem so round-tripping is lossless: `"16"`, `"16px"`, `"1rem"`, `"50%"`, `"{spacing.base}"`, `"$spacing.base"`, `"{spacing.base} * 2"`, `"rgba({brand}, 0.5)"`. Both `{path}` and `$path` reference syntaxes are accepted everywhere — see `source/refPatterns.ts` (single source of truth for the regex) and `source/references.ts` (`findReferences`, `containsReference`, `asPureReference`, `replaceReference`, `substituteReferences`). Composite values store either `{ source: "{path}" }` (whole-token reference) or `{ parts: { fontFamily, fontSize, … } }` with each part as its own source string resolved independently.

`source/hardenedParser.ts` is the shared `expr-eval` instance with a whitelist of operators/functions — never `new Parser()` directly.

### Token resolution

Three paths, all land in `tokens/resolution/`:

1. `tokenStore.getFlatContext()` — path → Token map, built from active modes across non-disabled sets. Cached; invalidated on each observer tick.
2. `tokenStore.getContextWithOverrides(overrides)` — a node with a `themeOverrides` component resolves in a different scope. Not cached.
3. `resolveTokenValue(value, type, context)` — the pure, total resolver. It returns exactly one immutable `Resolved | Missing | Conflict | Cycle | Invalid` result, dispatches through `parseSource()`, applies `narrowDimension` for unit conversion (`rem/em` → `× baseFontSize`, `%` → `÷ 100`, `px`/unitless → as-is), then applies `modifier` (color ops) for `'color'` types. Composite types fan out to `resolveCompositeTokenValue`, preserving the same tagged failures while recursively resolving each part.

### DTCG import/export

Whole-store import and export run through `tokens/tokenStoreCodec.ts` (native)
and `tokens/standardTokenStoreCodec.ts` (DTCG-compatible). Both are total and
structured: malformed or hostile data returns diagnostics and writes nothing.

There is no migration and no legacy reader. A document from before the Token
model fails structurally rather than being converted, and **scopes are neither
persisted nor emitted** — the record type has no field for them, and a
persisted `scopes` key is rejected by `preparePersistedTokenRecord`. A
foreign `$extensions.scopes` written by other DTCG tooling is ignored on import
rather than rejected.

Color modifiers ride on a vendor extension at
`$extensions[COLOR_MODIFY_EXTENSION_KEY].modify` (key currently `'designer'`;
consolidated in one constant in `serialization/valueCodec.ts`).

### Serialization

`tokens/serialization/` holds only what a Token VALUE needs, plus one
display projection:

- `valueCodec.ts` — per-value codec (`serializeTokenValue` /
  `parseTokenValue` / `dtcgToInternalType` / `internalToDtcgType` /
  `COLOR_MODIFY_EXTENSION_KEY`), shared with the canonical standard codec.
- `dtcgProjection.ts` — `tokensToDtcgJson`, which projects one Set's
  path-keyed Tokens onto the nested DTCG tree a surface can display. It is a
  WRITER with no parse counterpart, deliberately, so it cannot grow back into
  a second import lane.

### Token preview selection

`TokenPreviewSelection` explicitly selects canonical token state or canonical
state plus one owned draft. It applies throughout reference resolution, enabled
sets, dependency lookup and occurrence mode context. Owner selection excludes
all other private overlays; its snapshots do not use the shared derived cache.
Releasing an owner removes its revision state with the overlay.

### Token binding writes

Direct executable Property sources use `tokens/preparePropertySource.ts` as the canonical target-aware policy and materialization boundary. It resolves the authored source, validates Property compatibility and live collection/effect shape, and emits edit intents; Workspace plans and applies those intents atomically. `tokens/binding/writeBack.ts` remains the scalar writer for legacy/composite and inherited-instance paths that do not yet have direct Property-source ownership. Its `writeResolvedValue(graph, nodeId, target, literal, baseFontSize?, tokenPath?)` dispatches on `target.kind`:

- `transform` / `appearance` / `cornerRadius` / `cornerSmoothing` — `graph.updateComponent` with the narrowed scalar (`narrowNumber` / `narrowBoolean`).
- `fill` / `stroke` / `effect` — `graph.getCollectionItem` + `updateCollectionItem` by the target's item key (the item's `referenceId`), so the write lands on the right item even mid-transaction (CRDT lookup, not POJO shadow).
- `text` — dispatches further on `TEXT_FIELD_SCHEMA[target.field].storage` (`mark` / `paragraph-attr` / `container` / `content`).

**Tagged-unit text fields.** `lineHeight` and `letterSpacing` marks store `{ unit, value? }` tagged unions (`LineHeightValue = { unit: 'auto' } | { unit: 'px', value } | { unit: 'percent', value }`, same shape for `LetterSpacingValue`). The text-mark write path checks `TEXT_FIELD_SCHEMA[field].units` — if present, the literal goes through `narrowToTaggedDimension(literal, baseFontSize, units)` which builds the union from the literal's unit tag and the field's supported units; otherwise the scalar narrowing path runs (`narrowNumber`, string/boolean pass-through). The schema is the single source of truth — letterSpacing's `units: ['px', 'percent']` means a bound token can never produce `{ unit: 'auto' }` for it, even when the source string is the literal `'auto'`.

Known value-fidelity gap: the apply path (`packages/engine/src/tokens/apply.ts`) roundtrips through `resolveFromContext → resolvedValueToParsedLiteral`, and `literalToResolvedValue` runs `narrowDimension` which collapses `'120%'` to a `1.2` px-normalized number BEFORE writeBack sees the literal. The mark therefore lands with the correct SHAPE (renderer reads `value.unit` and doesn't fall through to NaN math) but the unit tag is always `'px'` and the value is the px-normalized number. Full fidelity requires bypassing the roundtrip for tagged-unit fields — see the TODO on `ResolvedTypographyValue.lineHeight` in `tokens/types.ts` for the fix sketch.

## Per-type behavior (`nodes/typeConfig/`)

Per-node-type and per-component behavior is declarative — two registries plus accessor functions, no scattered switch statements or `node.type === '…'` checks in callers.

**`NODE_TYPE_DEFINITIONS: NodeTypeDefinitionMap`** (`nodeDefinitions.ts`) is
exhaustive over `NodeType`. Each definition owns its display name, fresh
optional-component factory, direct-creation contract, wrapping behavior, and
the remaining static behavior groups:

| Group             | Field                                          | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defaults`        | `name`, `createComponents`                     | Human-readable name and a factory that returns fresh mutable optional components for every node. Transform is never a default.                                                                                                                                                                                                                                                                                                                 |
| `hitTest`         | `outlineOnly`                                  | Interior is click-through; only the outline is hittable (slice).                                                                                                                                                                                                                                                                                                                                                                               |
| `parenting`       | `acceptsChildren`                              | Data-model capability to hold children (frame, section).                                                                                                                                                                                                                                                                                                                                                                                       |
| `parenting`       | `rootOnly`                                     | Must live at the document root (slice).                                                                                                                                                                                                                                                                                                                                                                                                        |
| `parenting`       | `allowedParentTypes`                           | `NodeType[] \| null` — child whitelists parent types it may live under (root always allowed regardless). `null` = no restriction. Section restricts to `['section']` — sections may only be nested inside other sections or at root.                                                                                                                                                                                                           |
| `parenting`       | `scalesDescendants`                            | When this container resizes, do descendants scale? Frame: true. Section: false.                                                                                                                                                                                                                                                                                                                                                                |
| `parenting`       | `absorbsSiblingsOnPlace`                       | On placement paths that request post-place absorption — paste, duplicate, programmatic insert, canvas drag-end, and layer-panel reparent — the engine sweeps siblings and absorbs those that pass the `overlapsFrame` threshold check AND fit inside the container in both dimensions. Direct click creation never requests absorption; direct drag creation uses `creation.interaction.drag.captureContainedSiblings` instead. Section: true. |
| `parenting`       | `unwrappable`                                  | "Ungroup" UX gesture (Cmd+Backspace) is offered: removes the node and promotes children to grandparent with positions preserved. Frame: true. Section: true.                                                                                                                                                                                                                                                                                   |
| `geometry`        | `primitive`                                    | `'rect' \| 'ellipse' \| 'polyline' \| 'path' \| 'radial' \| 'none'` — drives shadow shape, snapping, sub-paths.                                                                                                                                                                                                                                                                                                                                |
| `autoLayout`      | `participates`                                 | Counts in flex-style auto-layout flow when nested in a flow frame.                                                                                                                                                                                                                                                                                                                                                                             |
| `creation`        | `interaction`                                  | Discriminated direct-creation interaction: `'viewport-box'`, `'linear-segment'`, `'text-box'`, `'asset-placement'`, or `null` when the type cannot be created directly.                                                                                                                                                                                                                                                                        |
| `creation`        | `propertyMemory`                               | Optional typed session-sticky creation-property declaration: baseline, exhaustive field parsers/equality, and capture source. Text uses an external adapter for editor/ProseMirror state; Frame snapshots canonical width/height directly from resolved nodes.                                                                                                                                                                                 |
| `wrapping`        | `removesDefaultFillsWhenWrappingExistingNodes` | When `wrapInContainer` creates this type around existing nodes, remove its default fills. Frame opts in; Section and Group do not.                                                                                                                                                                                                                                                                                                             |
| `editing`         | `textEditable`                                 | Double-click enters text editing.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `componentSystem` | `componentable`                                | Can this type be turned into a component via `createComponent`? Default: true. Section: false — the componentSet wrapper is always a frame, and section's `allowedParentTypes: ['section']` rejects frame parents, so the engine would fail mid-wrap anyway; this flag lets the surface op reject upfront with a clear error.                                                                                                                  |
| `display`         | `containerLabelFontSizePx`                     | Screen-pixel font size used by the renderer's container-label plugin (above frames/sections). Default: 11. Section: 12 (larger to emphasize sections as top-level grouping containers).                                                                                                                                                                                                                                                        |
| `display`         | `hidesChildContainerLabels`                    | When this type is a parent, its eligible children skip the container label. Standard nesting convention: a frame inside another frame doesn't get its own label (the outer frame's bounds already convey the container). Frame: true. Section: false (sections are organizational, like folders — their children still get labels).                                                                                                            |

`creation.interaction` owns both click and drag policy. `viewport-box` uses a
centered click box whose size policy is either `responsive-max` (capped at
100×100, or 500×500 for section) or `creation-properties` (Frame's canonical
session-sticky width/height); dragging always uses pointer bounds independently
of the click policy. Frame and section set
`drag.captureContainedSiblings: true`: freeform drag creation stays transparent
while held, then freezes and applies the legal contained-sibling plan at
settlement. The activation is disabled inside auto-layout, where normal flow
insertion and fill rendering remain authoritative. Click creation is always a
discrete placement and neither captures nor runs post-place absorption.
`linear-segment` uses a centered horizontal 100×1 click
segment and endpoint geometry for dragging. `text-box` uses content-driven,
auto-both click layout and fixed bounds drag layout. `asset-placement` delegates
geometry to the placed asset. `null` disables direct creation.

Session-sticky memory remains config-driven. Adding node-local properties uses
the node type's typed creation-property shape plus `propertyMemory.fields` and a
`node-snapshot` capture declaration; generic product selection/edit capture and
storage then pick it up automatically. Sources outside the node model, such as
Text marks and editor state, provide an explicit external capture adapter.

Inherited behavior lives in `baseDefinition.ts`. Each registry entry supplies
its defaults factory and creation interaction, then overrides only behavior
that differs:

```ts
slice: defineNodeTypeWithoutCreationProperties(
  SLICE_DEFAULTS,
  viewportBoxCreation(),
  {
    hitTest: { outlineOnly: true },
    parenting: { rootOnly: true },
    geometry: { primitive: 'none' },
    autoLayout: { participates: false },
  },
),

section: defineNodeTypeWithoutCreationProperties(
  SECTION_DEFAULTS,
  viewportBoxCreation({
    maxSize: { width: 500, height: 500 },
    captureContainedSiblings: true,
  }),
  {
    accessibility: { role: 'group' },
    parenting: {
      acceptsChildren: true,
      allowedParentTypes: ['section'],
      scalesDescendants: false,
      absorbsSiblingsOnPlace: true,
      unwrappable: true,
      hoverBehavior: 'body',
    },
    geometry: { alwaysPixelSnaps: true },
    componentSystem: { componentable: false },
    display: { containerLabelFontSizePx: 12 },
  },
),
```

**`COMPONENT_CONFIG: Record<keyof NodeComponents, ComponentConfig>`** (`componentRegistry.ts`) — keyed by component key. Seven fields:

- `inertContainer` — when this component is on a node, the node is skipped by snap targeting, hit-testing bubbles through it, and drop-target detection excludes it (currently `componentSet`).
- `autoFitsToChildren` — continuously refits the node to the union of its children (currently `componentSet`).
- `autoFitPadding` — world-unit inset applied by component-anchored auto-fit (currently `20` for `componentSet`, otherwise `0`).
- `acceptsChildren: 'any' | 'none'` — coarse parent policy. `'none'` makes the parent read-only (currently `instance`).
- `validate: ValidatorFn | null` — relational/bilateral checks the declarative fields can't express. Receives `{ parent, child, getAncestors?, getDescendants? }`, returns `true` to **block** insertion.
- `hoverBehaviorOverride` — forces `'body'` or `'label-only'` hover behavior for nodes carrying the component; `null` leaves the node-type behavior in control.
- `suppressesHoverOverride` — suppresses sibling component hover overrides so the node-type behavior wins (currently `componentSet`).

Three components carry validators: `component` (variants must live inside a componentSet, gated on the child actually being a variant), `componentSet` (only the set's own variants pass through; foreign drops blocked), `instance` (cycle prevention — a subtree containing instance(s) cannot enter its source set's tree).

**Precomputed indices** (built once from `COMPONENT_CONFIG`):

- `INERT_COMPONENTS` — keys where `inertContainer === true`.
- `PARENT_RESTRICTING_COMPONENTS` — keys where `acceptsChildren === 'none'`.
- `COMPONENTS_WITH_VALIDATORS` — keys whose `validate !== null`. `canAcceptChild` iterates these in order.

### Accessors

Always read through the accessors in `accessors.ts`. Never branch on `node.type` directly in callers — add a field to `NodeTypeDefinition` instead.

```ts
import {
  getHitTestConfig,
  getParentingConfig,
  getParentingConfigByType,
  getGeometryConfig,
  getAutoLayoutConfig,
  getCreationDefinitionByType,
  getWrappingDefinitionByType,
  getEditingConfig,
  getComponentSystemConfig,
  getDisplayConfig,
  isInertContainer,
  canAcceptChild,
} from '@repo/engine/nodes';

getHitTestConfig(node).outlineOnly; // slice
getParentingConfig(node).acceptsChildren; // frame, section
getParentingConfig(node).absorbsSiblingsOnPlace; // section
getParentingConfig(node).unwrappable; // frame, section
getParentingConfigByType(type).scalesDescendants; // by-type variant (no node needed)
getGeometryConfig(node).primitive; // dispatch shape rendering
getAutoLayoutConfig(node).participates; // auto-layout skip
getCreationDefinitionByType(type).interaction; // direct creation policy
getCreationDefinitionByType(type).propertyMemory; // typed creation memory
getWrappingDefinitionByType(type).removesDefaultFillsWhenWrappingExistingNodes;
getEditingConfig(node).textEditable; // double-click → edit
getComponentSystemConfig(node).componentable; // createComponent gate (section: false)
getDisplayConfig(node).containerLabelFontSizePx; // renderer label font size (section: 12)
getDisplayConfig(node).hidesChildContainerLabels; // children skip label (frame: true; section: false)
isInertContainer(node); // any inertContainer flag set
```

### `canAcceptChild` — three-layer evaluation

`canAcceptChild(parent, child, getAncestors?, getDescendants?)` is the single source of truth for **where a node can be placed**. It checks, in order:

1. **Type-static** (NodeTypeDefinition) — `parent.parenting.acceptsChildren`, `child.parenting.rootOnly`, and `child.parenting.allowedParentTypes` (if non-null, the parent's type must be in the list; root is always allowed regardless).
2. **Parent-restricting components** — any component on the parent whose `acceptsChildren === 'none'` blocks (`instance`).
3. **Component validators** — every component in `COMPONENTS_WITH_VALIDATORS` runs its `validate` callback; the first to return `true` blocks.

**It is ADVISORY, not enforced.** `SceneGraph.addNode` and `SceneGraph.moveNode` do NOT call `canAcceptChild` — they write the parent link they are given. Nothing in the CRDT layer rejects a structurally illegal placement, so **every caller that inserts or reparents a node must invoke `canAcceptChild` itself before writing.** A path that forgets produces an illegal document silently; there is no backstop that will catch it. (A candidate-operation payload once committed a `section` under a read-only `instance` for exactly this reason.)

Prefer `canAcceptChildInGraph(graph, parent, child)` over the bare `canAcceptChild` — it wires the graph as the ancestor + descendant getter source so the relational validators (instance-cycle prevention, componentSet ownership) actually run. The bare form is for callers holding detached nodes with no graph.

Current callers, i.e. the pattern to follow:

| Caller                                                                               | Where                          |
| ------------------------------------------------------------------------------------ | ------------------------------ |
| `findDropTargetContainer` (canvas drag-and-drop drop target)                         | `scene/hierarchy.ts`           |
| `wrapInContainer`, `unwrapContainer`, `absorbOverlappingNodes`, `canConvertNodeType` | `operations/`                  |
| `validateSourceIr` (import IR — every parent→child edge)                             | `import/source-ir/validate.ts` |
| `CreationHandler` (parent resolution while drawing)                                  | `@repo/renderer`               |
| `useLayerDrag` (layers-panel drag controller)                                        | `@repo/product`                |
| `applyCandidateOperations` (validation stage of the untrusted candidate contract)    | `@repo/workspace`              |

### Adding new behavior

- **New node type:** add the variant to `NodeType` in `nodes/types.ts`, add defaults and an exhaustive entry to `NODE_TYPE_DEFINITIONS`, then extend the renderer delta/chrome projection and render-core decoding/paint paths that support the type.
- **New per-type knob:** add the field to the relevant definition group in `typeConfig/types.ts`, set its inherited value in `baseDefinition.ts`, and override it per type as needed. Callers read through the matching accessor.
- **New component-anchored rule:** add a `validate` callback (or `inertContainer` / `acceptsChildren: 'none'` flag) on the component's `COMPONENT_CONFIG` entry. The precomputed indices pick it up automatically; no caller changes needed.

### Field vs. validator — which to use

When introducing per-type behavior, pick the pattern based on how generic the concept is:

- **Definition field** (e.g., `parenting.acceptsChildren`, `parenting.unwrappable`, `parenting.absorbsSiblingsOnPlace`) — use when the concept is generic enough that multiple types could plausibly opt in. Even if only one type sets it `true` today, the field is justified if you can imagine another container/marker type legitimately wanting it (e.g., `unwrap` makes sense for section now, could make sense for frame ungroup or a future Board type tomorrow). Default to the safe baseline; opt in per type via `defineNodeType`. A field with one current consumer is fine when the semantic is reusable.
- **Validator callback on a component** (e.g., `COMPONENT_CONFIG.instance.validate`, `componentSet.validate`, `component.validate`) — use when the rule is niche and tied to a specific component's invariants (variants must live inside a componentSet, instances cannot reference their own subtree, etc.). The callback receives `{ parent, child, getAncestors?, getDescendants? }` and returns `true` to block insertion. Lives on the component registry, not on `NodeTypeDefinition`.

Rule of thumb: if you can ask "could another type want this?" and answer "plausibly yes" → field. Otherwise → validator.

## Geometry (`@repo/engine/geometry`)

Screen ↔ world coordinates, world transforms through nested frames, world-space AABB for rotated nodes, and combined bounds for multi-selection.

**Transforming a SELECTION is not here at all** — see [Selection](#selection-repoengineselection). Resize, scale and rotate each compose one matrix per selection scope in `src/selection/` and apply it through `applyScopeTransform`, so the general affine case — shear on a member turned relative to the box, mirroring past an anchor — falls out of the model instead of being special-cased per gesture. The AABB-based `computeResize` / `computeRotate` / `computeScale` (and their `*Single` variants) that used to live here had no callers left and were deleted; nothing in this folder builds a matrix from an angle any more, which the repo-wide lint guard in `@repo/eslint-config/transform-guard` now enforces file-wide.

```ts
screenToWorld(clientX, clientY, viewport);
worldToScreen(worldPoint, viewport);
getWorldTransform(graph, nodeId); // accumulated through frames
getNodeWorldBounds(graph, nodeId); // world-space AABB (geometry bounds only)
getNodeStrokeOutset(node); // max world-units strokes extend outside transform box
//   inside→0, center→width/2, outside→width
getEffectPadding(node); // max world-units visible effects extend outside box
//   per effect: radius + spread + max(|offset.x|, |offset.y|)
getNodeVisualBounds(graph, id); // world bounds expanded by stroke outset; selection
//   and spatial index. NOT the hit region — `nodeShapeDistance` answers that.
distanceToBounds(bounds, point); // STRAIGHT-LINE distance to a box, 0 inside it
getNodeWorldCorners(graph, id); // committed local corners mapped by the full world affine
getNodeRotatedVisualBounds(graph, id); // full-affine world AABB + stroke outset + effect padding
computeCombinedBounds(graph, ids); // AABB of a selection

overlapsFrame(item, frame, threshold); // drop-target helper
placeRightOfContent(graph, size?, contentIds?); // where a new page root lands: right of the
//   content, or centred on the origin of an empty page (web import, agent roots)
transformBoxesCoincide(childBox, parentBox); // the two are the SAME rectangle
```

`contourVerticesFromAffine(subPaths, localToWorld)` carries a contour out of a
node's own space into the world: anchors mapped through the complete affine and
bezier handles resolved from OFFSETS into ABSOLUTE endpoints, with the ring
boundaries kept (`startsSubPath`) so a compound shape's hole does not get joined
to its outer ring. Nothing is flattened — an affine maps a cubic to a cubic, and
the consumer that draws it knows the zoom it is drawing at. `pathEditVerticesFromAffine`
is the same walk for the path-edit overlay, which ignores the ring boundaries.

`WorldTransformCache` memoizes world transforms per graph version — reset by the renderer between frames.

`transformBoxesCoincide(child, parent)` takes two placed boxes — a
`TransformBox` is a `width × height` plus the complete `worldAffine` that carries
it — and answers whether they are the SAME rectangle: the same size, the same
turn, the same place. Not "mostly", and not "covers": a box one unit short does
not coincide, and neither does one that is larger, offset, turned, sheared or
mirrored. A larger box that merely CONTAINS the other is refused too, because
containing is not being.

The question is asked in the parent's LOCAL space, where the parent is the plain
rectangle `[0, width] × [0, height]`: the child's four corners are mapped there
and compared, in order, against the parent's own. Working in the parent's frame
is what makes a shared ancestor transform drop out — two boxes carried together
stay coincident wherever they are carried — and comparing corners IN ORDER is
what refuses a mirror, which lands on the same four points with two exchanged.

Corners match within a half-unit slack. That absorbs the matrix inversion's last
few ulps, but it is there mostly for AUTHORING NOISE: an import rounded to
hundredths, an auto-layout size that resolved to a fraction, a rectangle drawn
onto 199.98. Those are the same rectangle to anyone looking at them.

It is STRUCTURAL: translation, ancestor transforms, rotation, skew and flip
count; opacity, contour, clipping, stroke and effects do not. Anything
unmeasurable — a degenerate or non-finite box, an affine that cannot be
inverted — fails closed at `false`.

It takes boxes rather than node ids because its callers compare things that
reach geometry by different routes: a concrete node through `nodeWorldAffine`,
and a logical layer rendered by an instance through its resolved
`worldAffine` — only one of which has an id in the graph.

Do not confuse it with its neighbour `overlapsFrame(item, frame, threshold)`,
which answers a DROP-TARGET question from axis-aligned bounds and a ratio.

`getNodeWorldCorners` maps all four committed local corners directly through `nodeWorldAffine`, preserving the complete ancestor composition, including the axis magnitudes introduced by nested skews. `getNodeRotatedVisualBounds` takes the AABB of those corners and inflates it uniformly by `getNodeStrokeOutset(node) + getEffectPadding(node)`, so committed bounds remain exact under the full affine. `getWorldTransform` and the renderer's compatibility `EffectiveWorldTransform` expose only position, rotation, and skew; secondary chrome that rebuilds geometry from that projection can still omit composed axis scale and should use the committed or effective world-corner APIs when exact geometry matters.

### The corner kernel (`@repo/engine/geometry`)

`cornerKernel.ts` is the ONE construction of a rounded or smoothed corner in the
MODEL. A rectangle and a polygon dragged to the same corner smoothing get the
same corner out of it, because there is nowhere else in the model for either of
them to get one — the rectangle places its points at the box corners, the radial
shape places them on an ellipse, and both then hand their ring to this.

```ts
roundedCornerVertices({ previous, corner, next, radius, smoothing, budget });
roundContourCorners(points, radii, smoothing); // the whole closed ring
cornerSetbackDemand(previous, corner, next, radius); // what a corner wants
contourCornerRadii(points, radii); // the radius each corner actually gets
```

A corner is two edges meeting at an interior angle `α`, turning by `θ = π − α`.
Rounding lays a circle of radius `r` tangent to both edges, which puts each
contact point a setback of `r / tan(α/2)` back along its edge and gives the arc
between them a sweep of exactly `θ`. Smoothing spends part of that sweep on a
pair of zero-curvature transitions instead — `arcMeasure = θ · (1 − smoothing)`,
the remainder split evenly into a tilt at each end, with the corner reaching
`1 + smoothing` setbacks along each edge to make room. At `smoothing = 0` the
corner IS the tangent arc and emits two anchors; partial smoothing emits four
(onset, the arc's two ends, outset); full smoothing emits three, the arc having
closed to a single apex.

The construction is stated in terms of `α` throughout, so a hexagon's 120°
corner and a star's spike are the same corner as a rectangle's, drawn at their
own angles. It replaces a right-angle-only squircle on one side and, on the
other, a cruder radial approximation that drew the plain arc with its Bézier
handles LENGTHENED by `1 + smoothing`; that approximation is gone.

**Radii clamp to the corner's budget.** A corner may consume at most its own
share of each edge it sits on, and the two corners of an edge split it in
proportion to what they ask for. A radius past that share is genuinely reduced
to it, so neighbouring corners meet at most exactly and no corner is ever drawn
past the edge it sits on — a heavily rounded rectangle becomes a clean capsule.
Whatever budget the arc leaves over is what the smoothing can afford, so a
corner already at its limit draws a plain arc however far the slider is pushed.

Degenerate corners — a zero-length edge, collinear neighbours, a collapsed
spike, no radius, no budget — stay sharp rather than producing invalid geometry.

The kernel is pure, total and deterministic, with no engine state and no scene
lookups, so it can be transcribed rather than reinterpreted. Its Rust twin lives
in `render-core`'s `render/geometry/corner_kernel.rs` — one module serving both
the rectangle and the radial shapes there, as here — and the two are pinned
against each other by the shared corpora in
`__tests__/geometry/radialShapeParity.test.ts` and
`__tests__/geometry/boxGeometryParity.test.ts`. `contourCornerRadii` is
published for the renderer's sake: a rectangle painted as a Skia `RRect` carries
per-corner radii rather than a contour, and they have to be the radii this ring
would round with. It is the RADIUS rather than the budget deliberately — a
consumer handed the budget would have to restate the reduction to get from one
to the other, which is exactly the second statement of the rule this kernel
exists to prevent.

**What the pixels do with it.** A rectangle WITHOUT smoothing is painted as that
`RRect` — the true circular arc this kernel emits as a cubic. The two differ by
at most `2.7e-4 · r`, a known property of the approximation and about a
hundredth of a pixel at any radius a designer types; the box corpus measures
that gap against a stated bound rather than assuming it. With smoothing, and for
every polygon and star, the renderer paints this contour verbatim.

**One neighbour it is not.** `borderGeometry.ts` builds a rectangle's per-side
STROKE ring from elliptical corner radii and signed insets. Different job, no
smoothing in it — and it clamps each radius to half the working rect rather than
to a proportional share, so a rect's stroke ring and its own contour part
company at radii past half an edge.

### SpatialIndex (`@repo/engine/geometry`)

`SpatialIndex` is a pure spatial structure over node AABBs, backed by an R-tree (`rbush`). It maps string ids → axis-aligned bounding boxes and answers "which ids intersect this rect?" in ~O(log n + k) instead of an O(n) brute-force scan. Consumers (the renderer) keep one in step with the scene's visual bounds and query it for hit-test candidate pre-filtering.

```ts
const index = new SpatialIndex();
index.insert(id, bounds)              // add (replaces if id exists)
index.update(id, bounds)              // remove-by-ref + reinsert (no equals scan)
index.remove(id)                      // no-op if untracked
index.bulkLoad(entries)               // clear + RBush bulk-load (better-balanced tree)
index.insertMany(entries)             // add/replace a batch: one bulk-built subtree, others kept
index.search(rect): string[]          // ids whose AABB intersects rect
index.has(id): boolean
index.clear()
index.size                            // getter
```

`update` keeps a `Map<id, item>` alongside the tree so RBush gets the exact stored object reference back — its default `remove` compares by reference, so there's no per-entry equals scan. `bulkLoad` is preferred over per-id `insert` on a full rebuild.

## Selection (`@repo/engine/selection`)

Transforming a SELECTION — rotate, resize, scale — rather than a single node. A
gesture splits its selection into **scopes**, builds **one affine matrix per
scope per frame**, and composes that matrix onto every member. Because every
gesture reduces to a matrix, rotation, shear and mirroring are handled once
instead of once per gesture, and a new gesture only has to say what its matrix
is.

A **scale is a resize with two inputs set** — its axes coupled, and its scopes
carrying each member's subtree — not a second geometry. That is the whole of the
difference, and it is why there is one pipeline here rather than two.

`@repo/renderer` owns the gestures; this module owns the geometry.

### `Scope` — a frozen snapshot, not a query

A `Scope` is a group of selected nodes that **share a parent**, together with a
copy of each member's transform. Everything is expressed in the **parent's local
space** — the only space in which the group's transform is well defined — and
`parentWorld` is the bridge back out to world space.

```ts
interface Scope {
  readonly parentId: string | null; // null = page root; parentWorld is identity
  readonly members: readonly ScopeMember[]; // { id, transform } snapshots
  readonly carried: readonly CarriedMember[]; // + { containerId }, parents first
  readonly parentWorld: Affine2D;
  readonly bounds: Bounds; // union of the MEMBERS' boxes, parent space
  readonly orientation: number; // members' shared rotation, or 0 if they differ
}
```

`carried` is the subtree a scale drags along. It is a **second member list, not a
second kind of selection**: `bounds`, `orientation` and the box the handles ride
are measured from `members` alone, so a descendant hanging outside its container
cannot move a handle. `applyScopeTransform` is the only thing that PLACES it;
`snapResizeCorrection` reads it too, to refuse a correction that would shear a
carried descendant the drag has turned.

It is built **once, when the gesture starts**, and is immutable until the gesture
ends. That is a correctness requirement, not an optimisation: every stage
measures its matrix against the state the drag STARTED from and then moves the
very members it measured. Re-reading them mid-drag would feed the result into its
own input — the pivot would chase the members it is turning, and one pointer
position would give a different answer on every frame. The freeze also keeps a
gesture off mid-transaction reads, where `SceneGraph`'s shadow still reports
pre-gesture state.

`resolveScopes(ids, graph)` and `carrySubtrees(scopes, graph)` are the **only**
functions in the module that touch the graph. Scope order follows each parent's
first appearance in `ids`; ids absent from the graph are skipped.

`carrySubtrees` is separate from `resolveScopes` on purpose. The split into
scopes is resolved once and shared with the chrome, so the box the user grabs and
the box the gesture measures are one derivation. Whether the drag CARRIES the
subtree is decided a moment later — from the modifier held and the container's
own kind — and answering it by resolving the selection a second time would make
the two answers merely likely to agree. A member contributes its descendants when
its type declares `parenting.scalesDescendants`; a selected descendant, and
everything under it, is left to its own scope.

### The pipeline

```ts
import {
  resolveScopes,
  carrySubtrees,
  rotateScope,
  resizeScope,
  applySelectionTransform,
  snapAnchorDelta,
  type Scope,
  type ScopeSelectionBox,
} from '@repo/engine/selection';
import type { Point } from '@repo/engine/geometry';

// ONCE, on gesture start:
const resolved = resolveScopes(selectedIds, graph);
const scopes = isScale ? carrySubtrees(resolved, graph) : resolved;
// The renderer retains the exact chrome box hit-tested at pointerdown and
// selectionBoxPlacement(entry) converts it from world to this parent-local form.
declare const boxes: readonly ScopeSelectionBox[];
declare const pivots: readonly Point[];

// EVERY FRAME: say what each scope's matrix is, then write the selection out.
const placements = scopes.map((scope, index) => ({
  scope,
  matrix: rotateScope(scope, { pivot: pivots[index]!, deltaDeg }), // …or
  // matrix: resizeScope({ handle, delta, anchor, coupling, box: boxes[index]! }),
}));
const patches = applySelectionTransform(placements); // Map<id, Partial<TransformComponent>>
```

- **`rotateScope(scope, { pivot, deltaDeg })`** — `translate(pivot) · rotate(δ) ·
translate(-pivot)`, a rigid-body turn. `pivot` is required: the gesture owner
  selects and freezes it before calling the engine, and `rotateScope` never
  derives a fallback from `Scope.bounds`.
- **`resizeScope({ handle, delta, anchor, coupling, box })`** — a scale
  about a fixed point, measured **in the frame of the box the handles ride**.
  `box` is an explicit `ScopeSelectionBox`, whose `boxToParent` maps the local
  rectangle into the scope parent's space. The renderer creates it from the
  visible world box through `selectionBoxPlacement`; engine never remeasures
  scope members to derive a resize frame.
  It knows nothing about the keyboard: `anchor` (`'opposite' | 'center'`) and
  `coupling` (`'free' | 'uniform'`) are what a modifier means, so re-mapping a key
  never reaches the geometry. `delta` arrives in the scope's parent space.
  Dragging a handle past its anchor inverts the factor and MIRRORS the selection;
  only exactly-zero is refused, pushed out to a floor (`MIN_RESIZE_SCALE`, in
  `resizeScope.ts`) with its sign kept, because a singular matrix decomposes to a
  ±90° skew the write path rejects.
- **`applyScopeTransform(scope, matrix)`** — the one place a gesture meets a
  member. Pure, over the snapshot. Each member is **conjugated through its own
  frame** — `A⁻¹ · M · A · L`, where `A` carries the member's parent space into
  the scope's. A selected member's `A` is the identity, so that is the plain
  `M · L` it has always been, bit for bit; a carried member's is the chain of
  boxes it is nested in. The result is decomposed and emitted as box fields: the
  size absorbs the scale, the position is derived from the CENTRE (the one point
  that survives the trip at any orientation), and `skew` and `flipHorizontal` are
  ALWAYS emitted — a patch is merged, so omitting a field would strand a shear or
  a reflection the new matrix has undone.

  The two sides of the conjugation are **not the same frame**: `A` is where the
  container sat at gesture start and `A⁻¹` where it has MOVED to. A carried
  member's container is being transformed in the same gesture, and freezing one
  frame for both sides counts the container's own displacement twice. It cancels
  exactly when the matrix's fixed point is the container's own origin — which is
  what a plain corner drag produces, so a fixture written by hand tends not to
  notice; Alt anchors the centre and does not.

- **`applySelectionTransform(placements)`** — the same act across a whole
  selection: one `ScopePlacement` (`{ scope, matrix }`) per scope in, one patch
  map out. A gesture supplies its matrices and nothing else, so group flip, a
  pinch and a handle drag cannot assemble their patches three subtly different
  ways. Ids never collide, because `resolveScopes` groups by shared parent and
  `carrySubtrees` skips anything already selected — a node belongs to exactly one
  scope, so merging is a union rather than a precedence rule.

  It takes **placements rather than a `(scope) => matrix` callback** on purpose.
  A stage already sits between deciding the matrices and applying them:
  `snapResizeCorrection` has to measure the box EVERY scope's matrix lands in
  before any of them is composed onto a member. A callback would build the
  matrices inside the applier where no stage can reach them. As values,
  `ScopePlacement[]` is both that stage's input and its output, so
  gesture → correction → apply speaks one vocabulary the whole way down.

  Which FIELDS a patch carries stays with the gesture: `applyScopeTransform`
  emits the full box because a resize can move every field of it, and a rigid
  turn trims to position and angle afterwards, because re-emitting a size that
  changed by 1e-14 rescales a polyline's points.

- **`snapResizeCorrection(placements, freeEdges, targets, threshold, coupling?)`** — given
  where the gesture's matrices land the selection, the correction that puts that
  box on nearby targets, in WORLD space, plus the guides to draw. The caller
  composes it on the LEFT of each scope's matrix, so **snapping corrects the
  matrix rather than rewriting the finished patches**: a snapped element is
  placed by the same composition an unsnapped one is. One correction is measured
  over the whole selection, because one handle is being dragged and the box the
  user watches for a guide is the union. The correction is a scale about a point,
  so it returns the identity unless every box it would land on is
  world-axis-aligned — a turned or sheared member would be SHEARED by it. That
  precondition replaces two `rotation !== 0` bail-outs which stated the same rule
  as guards keeping wrong arithmetic out of sight. Under `coupling: 'uniform'`
  (Shift) only the nearer axis's snap is honoured, as one factor on both axes
  about the resize's own anchor, so a proportional resize still snaps.

  This is the one place the module reads `@repo/engine/snapping`, and the
  direction is one-way: snapping owns target computation and knows nothing about
  scopes.

`memberCorners` stays private. Pivot selection belongs to the rotation-session
owner, so the engine neither publishes a second pivot helper nor derives one
from a scope.

### `orientation` anchors the Shift-snap, and nothing else

`Scope.orientation` is the members' shared rotation (0 when they disagree, within
`SELECTION_ORIENTATION_EPSILON_DEG`). Its ONLY consumer is `snapAnchorDelta(anchor,
rawDeltaDeg)`, which snaps the **resulting orientation** rather than the bare
delta: the anchor's current orientation is added in, the SUM is snapped to
`SELECTION_ROTATION_SNAP_DEGREES`, and the orientation is taken back out. An anchor already
at 7° therefore snaps to 15, not to 7 + 15, and there is no dead zone — from 29°
the stop at 30 is a legal one-degree move. Ties resolve to the higher stop on
both sides of zero, which keeps the rule monotonic. The caller applies the
returned delta to EVERY scope, including the anchor, so a scope that sat 3° off
its neighbour stays 3° off it.

It is deliberately NOT the input to a resize: the visible box captured by the
renderer, not a scope orientation, owns the resize frame.

### The measured rules

These come from an audit of a reference design tool (2026-08-06/07) and are
frozen. The readings live in `__tests__/selection/__goldens__/scopeTransforms.ts`;
changing an expectation needs a fresh measurement, not a patched digit.

- **The selection box is axis-aligned from two elements upward, and rotated for a
  single element.** MEASURED: two rectangles sharing a 30° rotation report a box
  of 963.62 × 650.11 — the axis-aligned union of the two turned rectangles, where
  the union measured in their shared 30° frame would be 986.32 × 300.00. A lone
  element's box IS that element, drawn turned with it. Renderer
  `selectionScopeBoxes` makes this whole-selection decision once, and
  `selectionBoxPlacement` carries that exact visible box into engine's parent
  space; deriving it per scope would hand a turned box to each member of a
  two-frame selection, which is not what the user is dragging.
- **The first rotation gesture pivots about that box's centre**, i.e. the centre
  of the axis-aligned union. Keeping that pivot stable until the selection
  changes is an owner decision, not a measured claim about re-grabs: the visible
  AABB is still remeasured after each gesture and may have a different centre.
- **Stretching a multi-element selection SHEARS members turned relative to the
  box** — that is the measured result, and it is why the model carries `skew` and
  why `applyScopeTransform` decomposes rather than assigning a width. A lone
  element is never sheared, because its box is its own.
- **The properties panel is a different verb and does NOT use this pipeline.** A
  panel field writes one absolute value onto each selected element independently
  — typing a rotation gives every element that angle without moving any of them,
  typing an X stacks the selection on that coordinate. A rotate DRAG snaps the
  anchor scope's orientation and shares the delta; the measurement separating the
  two landed on 30 and 29 where an absolute rule would have given 30 and 30. The
  panel lives in `@repo/product` and reaching for a pivot there would be
  answering the drag's question.

### What is NOT measured about the scale gesture

Folding scale into this pipeline changed two behaviours, and no probe in the
audit covers either. They are recorded here rather than presented as decisions:

- **Which axis a diagonal scale drag takes its factor from.** The scale gesture
  used to blend both — `(w + h + dx + dy) / (w + h)` — and now takes the axis
  pushed hardest in ratio terms, which is what `coupling: 'uniform'` has always
  meant for Shift on a resize. Identical on an edge handle; a different feel on a
  corner.
- **Scaling a rotated group.** The old paths disagreed with each other — the
  multi-selection one scaled the world AABB's corner, the single-element one the
  element's centre — and everything now measures in the visible box frame that
  `selectionBoxPlacement` converts for resize. Only the turned case moves.

Both are the shared rule rather than a preserved special case, because preserving
either would mean a permanent configuration field bought with an unmeasured
behaviour. Both want a probe before anyone treats them as settled.

The selection module uses direct named constants from `measured.ts`:
`SELECTION_ROTATION_SNAP_DEGREES` (15) is measured, while
`SELECTION_ORIENTATION_EPSILON_DEG` (1e-9) is a floating-point tolerance rather
than a measurement.

## Traversal (`@repo/engine/scene`)

A hit is answered by the SHAPE, not by the box around it.
`nodeShapeDistance(node, worldAffine, worldPoint, maxDistance?)` in
`scene/shapeHit.ts` is the one place that answers it, and both the concrete
graph (`hitTest`) and the logical layers inside a component instance (the
renderer's `hitTestInstanceTree`) go through it, so "where is this element?" has
one answer wherever it is asked.

It answers with a DISTANCE — `0` on the shape — rather than a yes or no, because
pointing is forgiven a little (see the allowance below) and because the same
number ORDERS two elements a pointer sits between, so the nearer one can win.
Both questions are the one measurement, taken once.

The region a node claims is its contour's INTERIOR under its fill rule, plus the
band its visible strokes paint OUTSIDE that contour:

- the contour comes from `nodeToSubPaths` and nowhere else, so corner radii,
  smoothing, a star's arms, an ellipse and an authored path are all the same
  question;
- it is tested through the node's full world affine, so rotation, skew and
  mirroring are exact rather than approximated by an axis-aligned box;
- a compound path's inner ring is a HOLE and a click passes through it — under
  `evenodd` whichever way it is wound, under `nonzero` when it is wound back;
- an open subpath is CLOSED for the interior test (it is filled as if it were)
  but its implied closing edge carries no stroke, because none is drawn there;
- PAINT IS NOT CONSULTED. A rectangle with no fill, or a fully transparent one,
  is exactly as clickable as an opaque one;
- EFFECTS ARE NOT PART OF IT. `getNodeStrokeOutset` widens the region;
  `getEffectPadding` deliberately does not, so a shadow or a blur never makes an
  element bigger to point at;
- a PER-SIDE stroke keeps its asymmetric reach. The stroke is credited as one
  distance, because a contour has no named sides — a star's arm is not a "top" —
  so the credit is the widest side's, and the answer is then FLOORED by the
  distance to the contour's box widened per side, in the node's own local space
  where "top" still means something. A 20-unit top-only border is therefore
  grabbable 20 units above the shape and nowhere else. Both terms are lower
  bounds, so their maximum is exact where the contour fills its own box — a
  rectangle, the only shape the product gives a per-side border — and generous
  where it does not.

`nodeHitContour(node)` is the gate underneath: THE contour a node draws, in its
own local space, or `null` where it draws none and the BOX rule takes over —
TEXT selects from anywhere in its box including the gaps between
letters, a GROUP is reached through its children, a SLICE keeps its outline-only
rule, and an INSTANCE is answered by the layers resolved inside it rather than
by its own frame. `nodeShapeDistance` measures through it, and the renderer's
hover outline DRAWS what it returns, so the shape a click lands on and the shape
the outline traces are one shape rather than two lists of types kept in step.

Where there is no contour the BOX takes over, and it is the box the node is
DRAWN in: `nodeBoxDistance(node, worldAffine, worldPoint)` measures in the node's
own space, so rotation, skew, mirroring and every ancestor's contribution are
carried, and `onNodeOutlineBand` puts a slice's band along that same turned
outline. An axis-aligned world rectangle cannot state either — it can report a
size and a projected origin and nothing else, which is why both take an affine
rather than a `Bounds`. A 200 × 40 block turned 45° is drawn as a diamond twice
as tall as the upright rectangle its origin and size describe, and shares only a
sliver with it. The renderer's `hitTestInstanceTree` reads the same two
functions, so a layer inside an instance is measured exactly as the same layer
outside one.

### The allowance

Exact geometry alone makes thin and pointy things hard to grab, so a pointer is
forgiven a short reach — `hitTest`'s `grabTolerance`, in world units. It is a
DISTANCE to the shape, uniform around every kind of node, which is what makes it
one rule rather than a rule per type:

- it follows a TURNED element round its own drawn edges, instead of ringing the
  box the element would occupy unturned;
- it is a straight line, so a corner is ROUNDED. Off a corner by the allowance
  on each axis is farther than the allowance away, and is refused — a box
  dilation would have granted half again as much diagonally;
- a shape with no area gets it too. A hairline path and the tip of a star are
  grabbable from the same short reach as the edge of a rectangle;
- it reaches the edge a FILL implies but no stroke draws, because the region
  ends there even though nothing is painted on it;
- a SLICE is the exception, and deliberately: its band is its own
  `sliceOutlineTolerance` and no grab allowance widens it, in either direction.

`nodeHitDistance(graph, id, worldPoint, sliceOutlineTolerance?, fullHitIds?,
maxDistance?, effectiveBox?)` is that measurement for a node IN A GRAPH — the
smallest `grabTolerance` at which `hitTest` would take the point for it, and
`Infinity` when no tolerance ever will. `hitTest` is exactly that number
compared against the tolerance in force, so a caller that must order candidates
by nearness (the renderer's `hitTestGrab`) asks the same question and cannot
drift from the answer the traversal will give.

```ts
hitTest(graph, worldPoint, sliceOutlineTolerance?, fullHitIds?, candidateIds?, grabTolerance?, effectiveBox?)
  // depth-first; respects isInertContainer. When candidateIds is supplied, a
  // non-candidate skips its own hit affine/contour work. A clipped ancestor
  // still resolves its affine to gate descendants against the transformed clip
  // region. Recursion otherwise remains unchanged: children of an unclipped
  // non-candidate frame are still visited because they may lie outside it.
  //
  // `effectiveBox` is asked, per node, for the box that node is DRAWN in when
  // its own transform does not say — an INSTANCE, whose box follows the
  // component it renders. `null` (or no callback) means the node's own size and
  // placement are the truth, which is every node but an instance.
nodeHitDistance(graph, id, worldPoint, sliceOutlineTolerance?, fullHitIds?, maxDistance?, effectiveBox?)
  // the smallest grabTolerance at which hitTest would take the point for this
  // node; 0 when the pointer is on it, Infinity when no tolerance ever will.
findFrameAtPoint(graph, worldX, worldY)
findDropTargetContainer(graph, bounds, excludeIds, threshold)  // any acceptsChildren node (frame or section)
resolveComponentHitTarget(graph, nodeId)      // bubble up hits to the nearest variant
resolveDropPoint(graph, worldX, worldY, parentPredicate?)
  // Pure helper used by both `insertAtWorldPoint` (mutating) and the
  // LocalScene preview interpreter (read-only) to share the same
  // world-point → (parentId, localX, localY) resolution logic. Picks the
  // deepest frame containing the point that passes `parentPredicate`
  // (e.g. skip ComponentSets), then subtracts the parent's world offset.
```

`getVisibleContentBounds(graph)` is the union of everything a page paints, and
`getPrimaryContent(graph)` is the part a viewer would call the work: each
visible root is one unit (an inert component set measured by its painted
variants), units within `1.5 × √area` of the larger one cluster transitively,
and the cluster with the largest summed area wins — its `bounds` and its
`rootIds` in page order, or `null` for an empty page — so a page preview frames
the main screens rather than a far-off sketch or a stray marker.

### Shared instance resolutions

`resolveInstanceTreeResult` takes an optional `memo: InstanceTreeMemo`, so the
readers of one canvas resolve an instance once instead of once each. An entry
keeps the resolved tree with every read its walk made — graph and
component-index calls, the parent placement it derived, each layout projection
— and is reused only where replaying those reads against the asking view gets
the same answers back (identity, or the same values a node, component and field
deep). Views that differ never share a tree, there is no revision to keep in
step, and the work a walk would charge is charged to the caller's budget all
the same. A walk reads only a set node's name, property definitions and default
variant, and of the instance's parent only its Flex layout and world affine, so
moving a set or renaming an ancestor keeps the tree. A projected switch
(`projection`) is never remembered. Two trees per instance, 512 instances,
cleared by the owner when it rebinds its graph.

## Operations (`@repo/engine/operations`)

Higher-level scene mutations composed from `SceneGraph` primitives. `wrapInContainer` and `absorbOverlappingNodes` wrap their multi-write work in `graph.batchUpdate(...)` so they emit a single shadow rebuild. `unwrapContainer` and `moveNodePreservingWorldPosition` do NOT batch internally — the caller is expected to wrap them in `await doc.atomic(...)` (or another outer `batchUpdate`) when single-undo-step semantics are needed.

```ts
import {
  moveNodePreservingWorldPosition,
  wrapInContainer,
  unwrapContainer,
  absorbOverlappingNodes,
  maybeAbsorbAfterPlace,
  convertNodeType,
  canConvertNodeType,
  prepareDuplicateForest,
} from '@repo/engine/operations';

// Reparent a node while keeping its visual world position.
// Recomputes local offset relative to the new parent's world transform.
moveNodePreservingWorldPosition(graph, id, newParentId, index?)

// Wrap a set of nodes in a new 'frame' or 'section' container.
// Aborts when: nodes have different parents, or canAcceptChild rejects the pair.
// Frame wrappers remove their default fills; sections keep theirs.
wrapInContainer(graph, nodeIds, type)   // type: 'frame' | 'section'

// Promote a container's children to its parent, then remove the container.
// Uses removeNodeOnly (not removeNode) because the byParent index is stale
// inside a coalescing doc.atomic. Returns the promoted child ids, or
// null if the grandparent rejects any child via canAcceptChild.
unwrapContainer(graph, id)  // → string[] | null

// Absorb overlapping siblings into a section: sweeps siblings that pass the
// `overlapsFrame(siblingBounds, sectionBounds, DROP_OVERLAP_THRESHOLD)` ratio
// check (the same predicate the renderer uses for drop-target detection)
// AND pass canAcceptChild, then reparents them in. Siblings larger than the
// container in either dimension are skipped — dropping the container onto a
// bigger element is "placed over/under" not "dropped into". Zero-size guard
// — no-ops on empty sections.
absorbOverlappingNodes(graph, sectionId)

// Called by placement paths that opt into post-place absorption — paste,
// duplicate, move (drag-end / layer reparent), and programmatic insertNode.
// Direct creation owns its separate click-vs-drag contract. If the placed node has
// absorbsSiblingsOnPlace === true (currently: section), calls
// absorbOverlappingNodes automatically. No-op for all other node types.
maybeAbsorbAfterPlace(graph, nodeId)

// Change a node's `type` in-place. All components (fills, strokes, transform,
// children, …) are preserved — only the type field flips. Returns false when
// the conversion would violate the current parent's `canAcceptChild` rules
// (e.g. frame → section while the parent is a non-section frame: section's
// `allowedParentTypes: ['section']` would reject it). `canConvertNodeType`
// runs the same predicate without mutating, so UI can hide the action.
convertNodeType(graph, id, newType)         // → boolean
canConvertNodeType(graph, id, newType)      // → boolean

// Snapshot a copy of every requested source WITHOUT touching the graph, then
// decide later what to do with it. Sources normalize to their ancestor-minimal
// roots (asking for a frame and something inside it asks for ONE copy); a
// variant sitting directly in its ComponentSet becomes an INSTANCE of that set,
// and everything else a deep clone whose references to the copied forest follow
// the copies while references outside it stay put.
prepareDuplicateForest(graph, sourceIds)
  // → { ok: true, prepared: PreparedDuplicateForest } | { ok: false, error }
```

**ALL-OR-NOTHING, at every step.** One failing root fails the whole request and
prepares nothing; both terminal acts preflight every source fingerprint and every
placement before writing their first node, so a forest never lands half-applied.
A `DuplicateForestFailure` is one of `missing-source`, `invalid-root-set`,
`singular-placement`, `stale-source` or `already-materialized`.

```ts
prepared.roots; // readonly { sourceId, resultId, anchorId }[] — normalized source order
prepared.nodeIds; // every id a terminal writes, in insertion order (ids only)
prepared.project(overlay, placement, options?); // draw it as LocalScene ghosts
prepared.materialize(graph, placement); // write it, as one batch
```

Preparation happens ONCE and the forest is immutable, which is what makes a
gesture's copies stable: the ids the user sees selected are the ids the terminal
writes. `project` may run as often as a preview needs; `materialize` is one-shot
and answers `already-materialized` on a second call. A `DuplicateRootPlacement`
overrides where one result root lands (`parentId` / `index` / `transform`) —
keyed by RESULT id, since a gesture places the copy, not the source — and the
caller owes it a `canAcceptChildInGraph` check, exactly as every other insertion
path does. Omitting a placement is always safe: the copy then lands under the
source's own parent, as its last child. `anchorId` names the node the copy
stands beside in that parent (the source, or a variant's Component Set);
Cmd+D places each copy directly after it with
`insertionPointsAfter(graph, roots.map((r) => r.anchorId))`, planned in one
pass because each insertion shifts the siblings after it. Paste uses the same
helper for "after the selected layer".

## Layout (`@repo/engine/layout`)

Auto-layout has one public scene contract: `FlexLayout` on the container and
`FlexItemLayout` on each child. `createAuthoredFlexState` decodes a closed scene
snapshot, `canonicalizeFlexState` normalizes it without source-specific runtime
branches, and `resolveFlexLayout` returns a pure geometry resolution. The
renderer owns the single atomic projection/write pipeline for those results.

## Paths (`@repo/engine/paths`)

Bezier paths with boolean operations (union, difference, intersect, exclude), curve smoothing, and conversions between point arrays and SVG-like representations. Used by pen/pencil tools and any shape whose geometry needs direct bezier editing.

`distanceToSubPaths(subPaths, point, fillRule, outset?, maxDistance?)` in
`hitGeometry.ts` is the point-against-contour primitive `nodeShapeDistance` is
built on — pure subpath maths, no node and no graph. It returns how far the
point is from the region the contour paints, `0` when it is on it. The interior
is SOLVED rather than sampled: each cubic is split at its y-extrema and the
resulting monotone pieces are bisected, so the boundary is resolved to
floating-point precision and no chord cuts a corner. Only the distance OUTSIDE
the outline flattens, to a tolerance of a hundredth of the stroke a segment
carries or — where there is no stroke to scale by — a ten-thousandth of the
curve's own bend, so the error stays a fixed small fraction of the thing being
measured rather than a fixed distance on the canvas. The relative floor also
bounds the subdivision at 87 pieces whatever the curve, so no authored path can
spend unbounded time inside a pointer move.

**`maxDistance` decides the ANSWER, never how the answer is reached.** Anything
farther comes back as `Infinity`, and that is all it does: it does not set the
flattening tolerance, it does not seed the bound that skips a segment by its own
box, and it does not decide whether to look at all. That restraint is
load-bearing rather than tidy. The grab resolver measures a node and then probes
at exactly the number it got back, so the second measurement has to BE the
first, bit for bit — and every shortcut that once keyed on the ceiling produced
the same bug in a different disguise: a shape the pointer was demonstrably near,
measured at some distance, then refused at exactly that distance. The rule is
pinned over the whole plane by
`__tests__/scene/invariants/hit-distance.invariants.test.ts`.

## Snapping (`@repo/engine/snapping`)

Pre-computed snap targets (frame edges, guide lines, other nodes) and a matcher that returns the closest snap for a moving bounding box.

```ts
getSnapTargets(graph, anchorIds, excludeIds?); // skips inert containers
computeSnap(movingBounds, targets, threshold, modifiers);
```

`getSnapTargets` takes TWO id sets because they answer two questions.
`anchorIds` says where to LOOK — each anchor is walked for its own siblings and
its own parent. `excludeIds` says what is DISQUALIFIED once found, and defaults
to the anchors. A MOVE passes one list: it looks around the nodes it carries,
and cannot land on them. A DUPLICATE passes the SOURCE ids and an EMPTY exclude
set — the copies are preview ghosts with no entry in the graph, so nothing needs
excluding, and the sources become ordinary targets so a copy can be lined up
against the original it was made from.

## Text (`@repo/engine/nodes` — text subsystem)

ProseMirror schema + headless commands shared by every editing surface — the in-canvas PM keymap, the property-panel buttons, and any future scripted call. Editing surfaces converge on these primitives so behavior stays in lockstep across keyboard shortcuts and panel UI.

**Text bodies — one capability (`scene/textBodyAccess.ts`, `nodes/text/textBody.ts`).** A text node's rich-text body is reached ONLY through four verbs on `SceneGraphLike`:

- `editTextBody(nodeId, edit)` — edit the body in place through a `TextBodyHandle` (`applyMark`, `applyParagraphAttr`, `applyListKind`, `setPlainText`, `materializeTextOverride`, `replaceContent`; `fragment` is exposed for READ helpers such as range resolution). It runs inside the caller's open transaction with no `transact()` of its own, so the node is reported changed with a `textBody` fact exactly as any nested body write. Returns `false` when the node has no body.
- `readTextBody(nodeId)` — the body as PM JSON.
- `getTextBodyRevision(nodeId)` — a revision that changes with every body change from ANY writer (the capability, the editor's `ySyncPlugin`, undo, remote updates) and is never reused across nodes, replaced bodies or graphs (`textBodyRevision(fragment)` is the value-level form). Caches over a body key on `(nodeId, revision)`, never on fragment identity — e.g. the renderer's `textIntrinsicSize` caches.
- `textBodyFragment(nodeId)` — the live fragment, for binding the text editor (`EditorMount`'s `ySyncPlugin`) and read-only position helpers. Never write to it.

A body VALUE no graph owns — a clone being materialized, a LocalScene overlay patch, an import draft — is edited with `editDetachedTextBody(fragment, edit)`, the same handle vocabulary. `node.components.text.doc` on a node value is for reading only. `SceneGraph` implements the verbs over `storedTextBody` (the node's body document, below, or a legacy nested `text:doc` fragment); projections (`projectedSceneGraph`, the value-preview graph) build them with `textBodyAccess(id => nodeTextBody(project(id)))`. PM commands take a `TextBodyCommandTarget` — `{ editTextBody }` (the keymap) or an explicit fragment resolver.

`__tests__/scene/textBodyBoundary.architecture.test.ts` enforces this: production code outside `nodes/text/`, `scene/nodeWrites.ts`, `scene/textBodyStore.ts` and `typeConfig/defaultComponents.ts` may not call a fragment write op (`applyMarkToYFragment`, `hydrateTextFragment`, `prosemirrorJSONToYXmlFragment`, …) or mutate `components.text.doc`, and only `text-editor/EditorMount.ts` may call `ySyncPlugin`.

**Body documents (`scene/textBodyStore.ts`).** Each text node's body is a `Y.XmlFragment` (`text-doc`) in a Y.Doc of its own; everything else about the node stays in the workspace document. The body's TRANSPORT stays there too: the node map holds, under `text:body`, the body's ordered log of Yjs updates (`Y.Array<Uint8Array>`, the carrier). Persistence, the realtime channel, snapshots, `captureSnapshot` / `createEphemeralFromSnapshot` and the server's op-log therefore carry bodies with no protocol change, and every peer rebuilds the same body document from the same log. (Yjs subdocuments were rejected: a subdocument's content is not part of its parent's updates, so neither y-indexeddb, the update channel nor a snapshot would carry it.) Under the compact store each log entry is one `text(nodeId, update)` op as it stands.

- `TextBodyStore` — one per workspace Y.Doc (`textBodyStoreFor(ydoc)`; `WorkspaceDoc` disposes it). Bodies are LAZY: a body document is built from its carrier the first time anything reads `components.text.doc` (a getter) or uses a verb, then follows entries peers, undo or a page clone append. Every local change to a body document — a verb, the editor's `ySyncPlugin`, a history revert — is appended to its carrier inside the open workspace transaction, or one opened with the body transaction's own origin, so undo grouping, edit authority and change classification see the origin a nested body write always carried. A body document writes under the workspace document's client id.
- Facts: what each body change did (content, formats, element attributes; `scene/textBodyEvents.ts`, the one reading shared with nested bodies) is kept per body until the graph publishes the carrier change, so a body edit reports the same `textBody` fact a nested body edit did.
- Lifecycle follows the carrier, which lives in the node map: deleting a node deletes it, undoing restores a copy of the same log, a page clone copies the bytes (`pageClone.ts`), and `copyTextBodyCarrier` copies one — the rebuilt document has the same item ids, so presence, colour-range anchors and recorded text history keep resolving. New nodes, duplicates and pastes get a fresh body (`createTextBodyCarrier`) from the node value's content, as before.
- History: `crdt/yjsHistory.ts` reports a carrier append as a `text` step whose `TextChange` is in the body document's own clock space; `YjsHistoryTarget.revertText` / `textChangeIsLive` act on the body through the store.
- Legacy documents: a node whose body is still nested under `text:doc` is read in place. The first write converts it (`convertLegacyTextBody`): every `editTextBody`, a whole-body `updateComponent('text', { doc })`, and `ensureTextBodyDocument(nodeId)`, which the text editor calls before binding (an untracked migration origin, never an undo entry of its own). The conversion is deterministic — the first entry is written under a client id derived from the node id — so two peers converting at once write the same bytes; the losing peer's body follows the winning carrier (`followCarrier`) and re-appends what only it had. Colour-range anchors are re-anchored onto the body, keeping their range ids.

**Schema (`schema.ts`).** Block nodes — `doc`, `paragraph` (with `textAlign` / `paragraphSpacing` / `paragraphIndent` attrs), `text`, `bullet_list`, `ordered_list`, `list_item`. Typography marks — `fontSize`, `fontFamily`, `fontWeight` (`400` regular, `700` bold), `fontStyle` (`'normal' | 'italic'`), `lineHeight`, `letterSpacing`, `textDecoration` (`'none' | 'underline' | 'strike' | 'underline-strike'`), `textCase` (`'none' | 'upper' | 'lower' | 'title' | 'small-caps'`), plus decoration sub-marks and `hyperlink`. Marks carry `{ value, tokenRef }`. The `fills` mark overrides the node's Fill for a text range; its bindings live in `valueSources`.

**Commands (`commands.ts`).** PM `Command`s that drive selection-scoped toggles + paragraph alignment:

- `toggleBold` / `toggleItalic` / `toggleUnderline` / `toggleStrike` — all four read the active mark via `findActiveMark` and dispatch `toggleMark` with the next state. Underline / strike compose so each shortcut flips its own bit of `'none' | 'underline' | 'strike' | 'underline-strike'` independently.
- `setTextAlign(target, align)` — closes over a `TextBodyCommandTarget` and writes `textAlign` to every paragraph touched by the current PM selection through the body's `applyParagraphAttr`. The keymap binds it directly (`Mod-l/e/r/Shift-j`); the property-panel alignment button calls the same factory with a resolver that points at the active editor's fragment. One write path through the CRDT, no dual-source races.

**`markOps.ts`.** Y-fragment write helpers shared by commands and binding code:

- `findActiveMark(state, type)` — read the active mark of `type` at the current PM selection, preferring `storedMarks` over `$from.marks()` so the value the next-typed character will inherit wins over the surrounding mark. Returns `null` if not present.
- `applyMarkToYFragment(fragment, markName, value, options?)` / `applyParagraphAttrToYFragment(fragment, attrName, value, options?)` — open a headless PM state from the Y fragment, dispatch an `addMark` / `setNodeMarkup`, write the resulting doc back. Idempotent. Runs inside whatever Yjs transaction the caller opened (no `transact()` of its own), so the caller wraps in `await doc.atomic(...)` when single-undo-step semantics are needed.

**`fontDefaults.ts`.** Canonical default font marks — `DEFAULT_FONT_FAMILY` (`'Inter'`), `DEFAULT_FONT_WEIGHT` (`400`), `DEFAULT_FONT_STYLE` (`'normal'`), and the derived `DEFAULT_ITALIC`. The schema declares its `fontFamily` / `fontWeight` / `fontStyle` marks with these, and the doc scanners resolve marks-absent runs to the same values — one source of truth, no lockstep-by-comment drift.

**`textDocFragment.ts`.** The single `textSchema`-bound PM-JSON↔Yjs round-trip, shared by every text-doc materialization in the engine so the `textSchema` reference lives in ONE place instead of being re-imported at each call site: `hydrateTextFragment(target, json)` (the one `prosemirrorJSONToYXmlFragment(textSchema, …)` write path), `textFragmentToPmJson(fragment)` (the read), `createStandaloneTextFragment(json)` (materialize a detached `Y.XmlFragment` in its own throwaway `Y.Doc`), and `cloneTextDocFragment(source)` (deep-clone an existing doc fragment — a `Y.XmlFragment` can't be `structuredClone`'d or shared, since a Y type has exactly one parent, so it round-trips through PM-JSON). `cloneNode` clones a text component's `doc` via `cloneTextDocFragment`; `SceneGraph` attaches an incoming temp fragment into the live workspace `Y.Doc` via `hydrateTextFragment` + `textFragmentToPmJson`.

**`buildTextDocFragment.ts`.** `buildTextDocFragment(paragraphs)` assembles a populated `Y.XmlFragment` from `{ attrs?, runs: [{ text, marks }] }[]` — maps the spec to PM-JSON, then delegates the materialization to `createStandaloneTextFragment` (above). Importers (web-import, the `.fig` importer) use it to build a text node's doc from already-mapped runs (empty `runs` → empty paragraph, so a blank line maps cleanly). The sibling `createInitialTextDoc(preset, fragment)` covers the editor's empty-doc-with-`storedMarks` case (caller-owned fragment) — same round-trip, different ownership model.

**`plainText.ts`.** Plain-text content access for a text node's `Y.XmlFragment`: `setPlainTextOnYFragment(fragment, text)` replaces the content with a single paragraph of plain text (an empty paragraph for `''`), `readPlainText(fragment)` reads it back, `countTextBlocks(fragment)` counts the block nodes. Same `prosemirrorJSONToYXmlFragment` write pattern as the rest of the subsystem.

**Document font scanners.** `scanDocFonts(scene) → UsedFont[]` walks text-node ProseMirror documents and returns the deduplicated `(family, weight, italic)` tuples used by the workspace, which drives font prewarming at open. `fontTupleKey(family, weight, italic)` is the shared tuple-key builder used by engine, renderer, and web font registries. `scanTextStyles(scene) → TextStyleSample[]` is a sibling per-run scanner that emits one `(family, weight, size, fills, charCount)` sample per run rather than deduplicating, so consumers can weight typography reuse by character count. Both scanners are pure document-model readers with no rendering dependency.

## HTML export (`@repo/engine/html-export`)

`serializeNodesToHtml(graph, rootIds, options)` writes one self-contained HTML
document for a subtree: `layout: 'snapshot'` keeps the captured geometry,
`'responsive'` ships a layout model and runtime that re-solve it in the page.
Resources are injected readers that may return only `data:` URLs, the document
CSP is `default-src 'none'` (inline scripts only when a runtime or behavior is
present), and `maxBytes` / `maxNodes` fail the whole export with a
`resource-limit` error rather than truncate it.
The successful result also carries the normalized initial page `viewport`
(local root size for one root, affine bounds for multiple roots after removing
nested selections), so presentation hosts use the export's own geometry.

**Markup splits geometry from look.** Every occurrence is a `.crystal-node`
(`data-crystal-id`, `data-crystal-name`, `data-crystal-key`, and
`data-crystal-behavior-owner` when it runs another node's behavior — see below)
carrying only its size and transform inline. This is the occurrence DOM
contract behavior code is written against:

```text
.crystal-node[data-crystal-id][data-crystal-key]
└── .crystal-body                 ← behavior CSS `&` and the script's `el`
    └── (.crystal-variant)        ← an instance's active variant only
        ├── .crystal-paint …      ← fills, strokes, image, shadows (one layer each)
        ├── .crystal-text         ← a text node's content
        └── .crystal-children     ← child occurrences, then each enabled entry's
            └── [data-crystal-behavior="<entry id>"]   behavior `html` wrapper
```

`.crystal-children` ignores the pointer (`pointer-events:none`), so anything
clickable inside a behavior `html` wrapper needs `pointer-events:auto`.
Native frame clipping and bounded export viewports use `overflow:clip`: they
crop paint without introducing an implicit CSS scrollport that captures a
descendant's sticky positioning. Explicit imported scroll owners establish
their own scrolling behavior.
Opacity, radius, effects and blend live as rules keyed by occurrence key in
`<style data-crystal-look>`, so a colour edit rewrites a rule rather than an
element.

**Colour variables.** Paint sits in layers ABOVE the body, so a `background` or
`color` set on the body is hidden or never reaches the glyphs. Instead, two
custom properties are read with the authored colour as the fallback:

- `--crystal-fill` — the topmost visible solid fill of a box-painted node
  (rect, frame, section, group, image) is `background:var(--crystal-fill,<colour>)`.
  Vector shapes (ellipse, polygon, star, path, line) paint through SVG and do
  not read it; gradient and image fills do not either.
- `--crystal-text-color` overrides solid text Fill colours through
  `color:var(--crystal-text-color,<colour>)`.

Every `.crystal-node` resets both to `initial`, so a value set on a node's
`.crystal-body` (`&:hover{--crystal-fill:#222}`) recolours only that node's own
paint and glyphs, never a descendant's; reach a child by its own body,
`&:hover [data-crystal-id="<child>"]>.crystal-body{--crystal-text-color:#fff}`.
The override replaces the colour, alpha included (`FILL_COLOR_VARIABLE` /
`TEXT_COLOR_VARIABLE` in `format.ts`).

**Behavior emission** (`emitBehavior.ts`). Entries are admitted once per
OWNER node id — shape-validated (`behavior-invalid`), each code field held to
`MAX_BEHAVIOR_CODE_BYTES` and the list to 32 (`behavior-limit-exceeded`), an
entry id owned by another node dropped (`behavior-entry-duplicate`). Disabled
entries ride the manifest with their flag and emit nothing. `css` becomes one
`[data-crystal-id=…]>.crystal-body{…}` rule in `<style data-crystal-behavior>`
only if a CSS-tokenizer pass proves it cannot close or escape that block
(`behavior-css-rejected`); `html` is emitted as a `data-crystal-behavior`
wrapper inside every occurrence's `.crystal-children`, after its child nodes,
only when it is a balanced fragment with no comment, raw-text or document-level
tag and no svg/math breakout (`behavior-html-rejected`). The manifest
(`#crystal-behavior`) lists every admitted entry, the page root keys and,
parallel to them, the node id each page stands for.

**Inherited variant behavior.** An instance occurrence keeps its own id but
draws its body from the active variant, so a variant ROOT's entries are
inherited by every instance that carries no `behavior` of its own (one that
does keeps its own entries instead). Those entries are admitted once, under the
variant, whichever occurrence is seen first — the variant itself, exported
alongside, included — and every inheriting occurrence carries
`data-crystal-behavior-owner="<variant id>"` (`BEHAVIOR_OWNER_ATTRIBUTE`). The
variant's rules then scope to
`[data-crystal-id=V]>.crystal-body,[data-crystal-behavior-owner=V]>.crystal-body`,
the runtime's body index lists each such body under the variant too, so the
entry (whose manifest `nodeId` is the variant) runs and cleans up once per
instance with that instance's body as `el`, and `crystal.el(V)` from inside an
instance resolves to that instance's own root. Layers inside a variant need
none of this: they keep their source id in every instance.

An instance may opt into `interactiveVariants`. Its HTML retains all family
variants under one stable placement, showing only its authored initial variant.
Alternative occurrence keys include the variant ID; ordinary instances retain
their existing keys and one-variant output. `crystal.setVariant(instanceId,
variantId)` switches only the transient presentation of that retained instance,
with inactive behavior cleanup and active-only inspection; invalid/ambiguous
targets return false. It does not change authored scene data.

**Keyframes.** A browser drops an `@keyframes` nested in a style rule, so each
`@keyframes` (or vendor-prefixed `@-webkit-keyframes`) block at the TOP LEVEL of
an entry's `css` is hoisted out of the scope rule to the top of the behavior
sheet, renamed `crystal-<digest of owner and entry>-<name>`
(`behaviorKeyframesName`, stable across exports), and every reference to it in
that entry's `animation` / `animation-name` / `-webkit-animation(-name)`
declarations is renamed to match. An entry sees only its own keyframes; a name
reached through `var()` is not renamed. The whole `css` is refused
(`behavior-css-rejected`) when a keyframes block cannot be hoisted safely: one
nested in a rule, a condition or another keyframes block, a name that is not a
plain identifier (a string, two names, a comment), a reserved name (`none`, a
CSS-wide keyword or any `animation` shorthand keyword such as `ease`,
`infinite` or `forwards`), or no block. The hoisted block passed the same
tokenizer scope check, so it is balanced and cannot escape.

An enabled entry's `params` become one more rule on the same body scope,
emitted just before the entry's own CSS: `--<key>:<value>` per param (number +
unit, the color hex, the select option, a toggle as `1` / `0`). Param values
are document data, so only a validated entry's params reach it, and the
declarations pass the same scope admission as authored CSS
(`behavior-params-rejected`). Rules land in entry order, so when two enabled
entries of one node declare the same key the later entry wins by the cascade.
The manifest carries each entry's typed values as `params` (absent when it has
none).

**Runtime contract.** An entry's `js` is compiled through a one-shot inline
`<script>` (the CSP forbids `eval`) as the body of
`(el, crystal) => void | cleanup` and runs once per occurrence body; the
returned cleanup runs before the entry re-runs or its element leaves. Listeners,
timers, frames and microtasks it registers are attributed to that binding and
released with it, and a throw, a compile error or a missing target is reported
on that entry without stopping the others. `crystal.el(id)` returns the nearest
occurrence body of a node (same instance first), `crystal.els(id)` all of them;
`crystal.navigate(frameId)`, `crystal.back()` and `crystal.report(entryId,
message)` go to the host adapter, which decides what they mean.
`crystal.params` is the calling entry's own `{ key: number | string | boolean }`
values, a frozen copy (empty on the unbound `window.crystal`), so CSS reads a
param as `var(--lift)` and script as `crystal.params.lift`.
`crystal.refs` likewise exposes a frozen copy of the calling entry's `nodeRefs`
(empty when unbound). Reference changes participate in manifest/patch equality
and clean up and rebind the changed entry.

**What behavior code cannot reach.** The CSP's `default-src 'none'` refuses
`fetch`, XHR, WebSocket, EventSource and every remote resource, and the runtime
deletes `RTCPeerConnection` (with its `webkit` / `moz` aliases) and
`RTCDataChannel` from the page window before the first entry runs, since no
shipped CSP directive governs WebRTC. A same-origin child frame an entry
creates still carries its own WebRTC globals. Navigation is the limit that
remains: a page can navigate its own frame (`location.href = …`), and that
request cannot be prevented from inside an iframe — a sandbox stops only
top-level navigation and CSP has no directive for a frame's own navigation.
An embedding host owns navigation handling; the runtime cannot block it.

**Standalone pages.** With `behavior: { host: 'standalone', additionalRoots }`
and one selected root, each additional root (an existing node-subtree frame,
not selected, not an ancestor of the selection, not nested in another page)
renders as a further hidden `<main>`; anything else warns
`behavior-root-unavailable`. Pages are addressed by NODE id, which differs from
the root key only for an instance root. The standalone adapter shows one page at
a time and keeps a 50-page `back` history. `collectNavigateClosure(graph,
rootIds)` supplies those roots: frames reachable through enabled `navigate`
entries, transitively, skipping missing targets, slices and anything already
inside an included frame, bounded by `maxNodes` visited.

**The live twin.** `serializeTwin(graph, rootId, { viewport, … })` forces the
responsive layout and the twin host, renders the frame alone, keeps `<main>`
fluid to the host viewport with the supplied minimum height, and returns the
document plus the `TwinPatch` (`bodyHtml`,
`lookCss`, `behaviorCss`, `model`, `entries`) read from the same build — so
applying a fresh patch to a document of the same state changes nothing. A twin
always carries its runtime and a manifest, even with behavior off, so it can
take patches.

Bridge messages cross a trust boundary in both directions and are read only
through the total parsers `parseTwinToHostMessage` / `parseHostToTwinMessage`,
which never throw and return a fresh object of known fields or `null`.
Twin → host: `crystal:ready`, `crystal:navigate { frameId, entryId }`,
`crystal:back`, `crystal:diagnostic { entryId, nodeId, message }`,
`crystal:patch-failed { message }`, `crystal:select { key, nodeId }`,
`crystal:modifier { primary }`, `crystal:inspect-geometry { hover, selection }`,
`crystal:pan-hold { held }`, `crystal:pan { dx, dy }` and `crystal:input` — a
forwarded key (Escape and the editor's zoom shortcuts; none of them
while a text field has focus, except the Cmd/Ctrl zoom keys) or wheel.
`crystal:pan-hold` reports the canvas's pan modifier, Space, held or released
with focus in the twin (released too on blur, hiding or uninstall); Space typed
into a field, pressed on a control Space activates (buttons, non-text inputs,
`summary`, their ARIA roles) or chorded with Cmd/Ctrl stays with the page, and
a claimed Space is prevented so it does not scroll the page. A middle-button
press is kept from the page entirely; while it is held each pointer move posts
`crystal:pan` with its `screenX`/`screenY` delta, so the twin moving under a
still pointer reads as no movement. A wheel carries a delta on its DOMINANT axis only, the other always 0,
plus `canScrollX/Y` for the page's capacity on both axes, so the host never
pans sideways while the page scrolls; the twin keeps a wheel it can scroll and
prevents one it cannot (or a zoom wheel or pinch). A click with the canvas's
primary modifier (`normalizeCanvasModifiers`: Cmd on Apple platforms, Ctrl
elsewhere) is the canvas's deep select: every pointer, mouse and click event of
it is stopped in the capture phase on the page window, so neither behavior code
nor a link sees it, and its primary-button press posts `crystal:select` with
the nearest `.crystal-node`'s `data-crystal-key` and `data-crystal-id`. A
plain click goes to the page as before. Host → twin: `crystal:patch`,
`crystal:viewport` and `crystal:inspect { on, keys }`.

**Inspect mode** (`runtime/twinInspect.ts`, twin host adapter only — never in a
standalone export). The twin posts `crystal:modifier` whenever its view of that
same select modifier changes: a key pressed or released with focus in the twin,
a pointer move carrying it, or the twin losing focus or being hidden
(released). While the host says `crystal:inspect { on: true, keys }`, the twin
shows the default arrow cursor everywhere and, at most once per animation
frame, measures the nearest `.crystal-node` under the pointer and every
occurrence whose `data-crystal-key` is in `keys`, posting
`crystal:inspect-geometry` only when that changed — so scrolling, a resize, a
patch or an animation are followed without a listener for each. Each entry is
an occurrence's key, node id and `quad`: the four corners, in twin CSS px, of
what it PAINTS — its `.crystal-body`, whose own transform carries a behavior's
hover lift or press scale — with every ancestor's transform applied, so the
outline follows the lifted element rather than the box it left. `getBoxQuads` is
Firefox-only, so the quad is built from the bounding rect: the linear part of a
chain of 2D transforms is the product of each element's own (origins, offsets
and scrolling only translate), which carries the untransformed `offsetWidth ×
offsetHeight` box, and the bounding rect fixes the translation — exact in every
engine for 2D transforms (a 3D transform contributes its 2D part; the separate
`rotate` / `scale` properties are not read). Off, the twin measures nothing and
the page is untouched; the page's own hover styling is never suppressed.

Strings are capped (`TWIN_MESSAGE_LIMITS`, `MAX_TWIN_PATCH_CHARS`), inspect
keys and quads to `TWIN_MESSAGE_LIMITS.inspect` (256), viewport sides to
`MAX_TWIN_VIEWPORT`. The twin adapter never navigates itself away: a link click
is kept unless it is an in-page `#` anchor.

**Patch apply** (`twinRuntime.ts`), in order: parse the body inertly and refuse
an unmorphable one before anything changes; clean up entries whose code, node,
enabled flag or params changed or vanished (`sameTwinBehaviorEntry`, the one
identity the twin and the behavior runtime diff by); morph `<main>` by occurrence key
(`morphByKey`) — a kept key keeps its element and page-script state, a key that
moves to another parent is re-created; swap the look and behavior style sheets
only when their text changed; then lay out; and finally re-bind entries against
the DOM as it now is. A param edit is therefore a style-sheet swap plus a
re-run of that entry alone, with no reload. Replacing a paint layer (a colour edit) is Crystal's look
and keeps the node's entries running; replacing a behavior wrapper or text
block releases them so they run again on the new markup. Layout takes one of
three tiers: changed paint layers, or a model that differs only in paint
(corners, borders), are re-sized from the geometry already solved (`repaint`);
added, removed or rebuilt nodes or replaced text re-solve with the current
model (`relayout`); any other model change — or one alongside structural
change — replaces the model and re-solves (`replaceModel`). A patch
that throws is reported as `crystal:patch-failed`; a patch arriving mid-apply is
queued, newest wins.

## Writes (CRDT plumbing)

All writes route through `transact(ydoc, origin, fn)` from `crdt/transact.ts`. `origin` is how `Y.UndoManager` decides what to track:

- **WorkspaceDoc instance** (`this`) — tracked by undo. Default for user-driven mutations.
- **`LocalOrigin` with `{ kind: 'local', label, host }`** — carries a label onto the stack item. Used by `doc.atomic(label, fn)`.
- **`{ kind: 'bootstrap' }`** — NOT tracked by undo. Used by `bootstrapIfEmpty()` in the workspace.
- **`{ kind: 'ephemeral', host }`** — NOT tracked by undo. Used for live-preview gesture writes that get rolled back and committed as a single labeled transaction on release.

Gotcha: **never attach `observeDeep` on an ancestor of `yNodes`**. Yjs delivers event paths relative to the outermost observed ancestor, which poisons SceneGraph's path semantics. Shallow `observe` on the parent map + per-entity observers is the correct split.

## History steps (`@repo/engine/history`)

The store-agnostic record of a committed change, consumed by
`@repo/workspace`'s `HistoryManager`. An entity is a path (`['pages', pageId,
'nodes', nodeId]`, a collection row `[..., 'fills', '#' + referenceId]`, a text
body `[..., 'text:body']`, or `[..., 'text:doc']` for a legacy nested one) holding a flat property map. A transaction reports
ordered steps: `property` (`key`, `before` → `after`, either may be `ABSENT`),
`lifecycle` (an entity's incarnation appeared, disappeared or was replaced;
the incarnation is an opaque `EntityInstance`) and `text` (an opaque per-body
`TextChange`). `HistoryTarget` is the port that inverts them: read / write a
property, compare / remove / restore an incarnation, revert a text change.

`crdt/yjsHistory.ts` implements both sides for the current Yjs storage:
`attachYjsHistoryRecorder` reads each accepted transaction in its
`afterTransaction` handler (before deleted content is collected) — every
`Y.Map` is an entity, a nested type is a child entity, an XML/text type is a
body — and `YjsHistoryTarget` restores an incarnation by a Yjs redo of exactly
the original items (so it is the same entity, and text changes recorded before
its removal still apply) and reverts a text change by a Yjs undo scoped to its
body. `textChangeIsLive` answers whether content a text change inserted still
exists (an atomic rollback keeps a body a peer typed into). The compact property
store implements the same port natively, with tombstones.

A batch may carry a `HistoryRetention`: with `retainDeletions`, the recorder
keeps from garbage collection what an undo could bring back — removed entities,
everything removed with them, deleted text (not values overwritten in a live map;
those are restored from the step) — plus, ref-counted, their live ancestors.
History releases it once the action leaves history; the released content is then
collected (never inside a transaction), which is what bounds memory.

## House rules

- **Always import from a subpath.** No top-level barrel.
- **`SceneGraph` and `TokenStore` are the canonical stateful aggregates.**
  They may own narrow stateful collaborators for derived data and previews
  (`ResolutionCache`, `TokenDependencyIndex`, `TokenPreviewStore`, and
  `LocalScene`), but those collaborators never become a second canonical
  document model: caches rebuild from their owner, indexes derive from Tokens,
  and preview stores are owner-scoped overlays. Other domain operations remain
  functions over these aggregates (or a `SceneGraphLike`).
- **`hasComponent` narrows types** instead of inheritance. No class-per-shape. `guards.ts` carries this one generic runtime check; everything else moves to `typeConfig/`.
- **Never branch on `node.type` in callers.** Read through `getHitTestConfig`/`getParentingConfig`/`getParentingConfigByType`/`getGeometryConfig`/`getAutoLayoutConfig`/`getCreationDefinitionByType`/`getEditingConfig`/`getComponentSystemConfig`/`getDisplayConfig`. If the answer isn't exposed, add a field to `NodeTypeDefinition` and a focused accessor.
- **`deepCloneSubtree` returns clones with `parentId` links only** — the scene graph derives each parent's child list from those links. Callers pass the clones through `addNode(clone, clone.parentId)` and the `byParent` index is populated by the graph itself.
- **Every insertion path must CALL `canAcceptChild` (`canAcceptChildInGraph` when a graph is at hand)** — don't reimplement the rules, and don't assume the graph enforces them. `SceneGraph.addNode` / `moveNode` write whatever parent link they're handed; the check is the caller's job and nothing catches a caller that skips it.
- **Hooks must not mutate synchronously.** Defer with `queueMicrotask()` if you must.
- **Resolve selection scopes ONCE per gesture and never re-measure one.** Hold the `Scope`, feed it back unchanged on every frame. `SelectionRotationSession` / `RotationStart` owns the explicit pivot; `rotateScope` only consumes it and must never derive one from `bounds`.
- **Never import `@repo/engine/testing` from production code** — the subpath export exists so test-only usage stays visible in imports.

## Testing

```bash
pnpm engine:test
pnpm --filter @repo/engine test:watch
pnpm engine:check-types
```

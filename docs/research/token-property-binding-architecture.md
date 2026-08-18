# Token-to-Properties binding architecture

Status: research note, not a product decision or implementation plan.

## Question

What target architecture best guarantees that:

1. a Property bound to a Token updates when the Token changes;
2. entering a source, choosing a Token in the picker, and later propagation obey
   one contract;
3. useful primitives can be shared with component/instance updates without
   coupling two different dependency models;
4. a short E2E journey verifies the public contract with high signal.

This note is based only on source code and tests in this repository. No external
specification is needed to decide this architecture.

## Decision summary

Keep the current **source metadata + materialized renderer value** model, but
route every source-bearing property change through one domain operation:

```text
SetPropertySource(scene target, binding target, authored source)
  -> target policy validates compatibility and units
  -> resolver produces the canonical property value
  -> edit planner decides direct-node vs instance-override ownership
  -> one workspace action writes value + source atomically
  -> dependency indexes drive the same operation during Token propagation
```

The shared primitive with components should be the existing canonical property
and edit infrastructure (`PropertyTarget`, property schema, `EditIntent`,
instance override storage). Component inheritance itself should not be reused as
Token propagation: components resolve a structural source lazily when an
override is absent, while Tokens form an arbitrary dependency graph and must
re-resolve explicit bindings.

## Facts from the current implementation

### The storage model is already suitable

- A node can store an authored source string independently of its renderer-ready
  property value in `valueSources`; sources may be literals, expressions, or
  Token references. See
  [`nodes/types.ts:391`](../../packages/engine/src/nodes/types.ts#L391).
- Binding a value currently writes both the source entry and a resolved component
  value. See
  [`values/apply.ts:117`](../../packages/client/product/src/features/editor/core/operations/values/apply.ts#L117)
  and
  [`values/apply.ts:203`](../../packages/client/product/src/features/editor/core/operations/values/apply.ts#L203).
- A typed property source follows the same broad storage strategy: a trivial
  number drops source metadata, while a unit/expression/reference retains it and
  writes the resolved value. See
  [`setValueSource.ts:76`](../../packages/client/product/src/features/editor/core/operations/values/setValueSource.ts#L76).
- Tests prove that the materialized property and source metadata are persisted
  together for expressions, units, references, invalid inputs, and collection
  fields. See
  [`setValueSource.test.ts:72`](../../packages/client/product/__tests__/editor/core/operations/setValueSource.test.ts#L72)
  and
  [`setValueSource.test.ts:259`](../../packages/client/product/__tests__/editor/core/operations/setValueSource.test.ts#L259).

This is the right representation for this codebase: renderers continue reading
plain scene values, while authoring retains enough information to re-resolve
them. Replacing it with source-only lazy evaluation would require renderer,
snapshot, export, text, and instance-resolution changes with no demonstrated
benefit.

### The contract is currently split across paths

- Picker binding calls the Product-level `applyVariable`, which writes directly
  through `SceneGraph` primitives. See
  [`useVariablePicker.ts:37`](../../packages/client/product/src/features/editor/core/values/hooks/useVariablePicker.ts#L37).
- A source typed into a numeric Property first uses the pure numeric resolver,
  then combines the ordinary property setter with a separate binding intent.
  See
  [`SourceablePropertyInput.tsx:253`](../../packages/client/product/src/features/editor/ui/values/SourceablePropertyInput.tsx#L253).
- A fallback path still calls `setValueSource`, which directly mutates the graph.
  See
  [`SourceablePropertyInput.tsx:275`](../../packages/client/product/src/features/editor/ui/values/SourceablePropertyInput.tsx#L275).
- Token edits call propagation explicitly from UI action wrappers. See
  [`useVariables.ts:131`](../../packages/client/product/src/features/editor/core/variables/useVariables.ts#L131)
  and
  [`useVariables.ts:176`](../../packages/client/product/src/features/editor/core/variables/useVariables.ts#L176).
- Compatibility, resolution, and write-back are separate switches:
  [`scoping.ts:15`](../../packages/engine/src/variables/binding/scoping.ts#L15),
  [`writeBack.ts:328`](../../packages/engine/src/variables/binding/writeBack.ts#L328),
  and
  [`writeBack.ts:103`](../../packages/engine/src/variables/binding/writeBack.ts#L103).

Therefore "picker works" does not prove "typed source works", and neither proves
that propagation will use identical ownership and write rules.

### Propagation is efficient for direct nodes, but incomplete as a universal contract

- `ValueSourceIndex` maintains a reverse map from referenced Token paths to bound
  nodes and updates it from scene lifecycle hooks. See
  [`ValueSourceIndex.ts:11`](../../packages/workspace/src/indexes/ValueSourceIndex.ts#L11)
  and
  [`ValueSourceIndex.ts:106`](../../packages/workspace/src/indexes/ValueSourceIndex.ts#L106).
- `VariableDependencyIndex` computes the transitive reverse closure between
  Tokens, so editing a primitive reaches consumers bound to a semantic Token.
  See
  [`VariableDependencyIndex.ts:5`](../../packages/engine/src/variables/VariableDependencyIndex.ts#L5)
  and
  [`VariableDependencyIndex.ts:50`](../../packages/engine/src/variables/VariableDependencyIndex.ts#L50).
- Propagation batches affected direct nodes by page and reuses
  `resolveAndWriteSource`. See
  [`propagateValueSources.ts:44`](../../packages/workspace/src/operations/values/propagateValueSources.ts#L44).
- Tests prove direct and transitive propagation, plus atomic and composite text
  updates. See
  [`propagateValueSources.test.ts:91`](../../packages/workspace/__tests__/operations/propagateValueSources.test.ts#L91)
  and
  [`propagateValueSources.test.ts:248`](../../packages/workspace/__tests__/operations/propagateValueSources.test.ts#L248).

However, the index scans only `node.components.valueSources`, and propagation
also rewrites only that component. It does not index or update a source stored
inside `instanceOverrides.properties[].value.valueSource`. Compare
[`ValueSourceIndex.ts:84`](../../packages/workspace/src/indexes/ValueSourceIndex.ts#L84)
with the instance-owned source shape in
[`componentIdentity.ts:149`](../../packages/engine/src/scene/componentIdentity.ts#L149).

The edit planner can already store a binding as an instance property override,
and its tests lock that behavior
([`editIntents.test.ts:428`](../../packages/engine/__tests__/operations/editIntents.test.ts#L428)),
but the current propagation index cannot discover that source afterward. This is
the clearest reason to make ownership planning and propagation use one
abstraction rather than teaching more UI paths about storage details.

## Reuse boundary with components

| Concern | Components/instances | Tokens | Reuse decision |
| --- | --- | --- | --- |
| Source relationship | Instance points to a component/variant tree. | A Property source may reference multiple Tokens and expressions; Tokens may reference other Tokens. | Do not reuse the dependency algorithm. |
| Update model | If an instance collection is absent, its source component remains live; presence means override. See [`instanceAppearance.ts:9`](../../packages/engine/src/scene/instanceAppearance.ts#L9). | A binding is explicit ownership metadata and its cached value must be re-resolved. | Preserve distinct update mechanisms. |
| Effective property | Source node plus canonical explicit instance overrides. See [`resolvedInstanceTree.ts:156`](../../packages/engine/src/scene/resolvedInstanceTree.ts#L156). | Resolved source plus target-specific conversion. | Reuse the effective-property and override machinery. |
| Edit ownership | The planner selects direct node storage or `instance-property-override`. See [`planEditIntent.ts:413`](../../packages/engine/src/operations/planEditIntent.ts#L413). | The same choice is required when a Token is applied to an ordinary node, instance root, or instance descendant. | Reuse this planner; do not bypass it from picker/Properties. |
| Atomicity | `applyEditIntents` plans the complete batch before writing in one Workspace action. See [`applyEditIntents.ts:27`](../../packages/workspace/src/operations/applyEditIntents.ts#L27). | Resolved value and source metadata must succeed or fail together. | Reuse the batch/action boundary. |

The component mechanism contributes **property identity, ownership, override
storage, and atomic editing**. It does not contribute Token dependency traversal
or source parsing.

## Recommended target architecture

### 1. One binding policy per canonical target

Make one engine-owned policy the only place that answers:

- which Token types are accepted;
- which authored literals, expressions, and units are valid;
- how a source resolves in a supplied Token context;
- how the resolved result maps to the canonical Property value;
- whether source metadata is retained;
- how composite Tokens fan out into atomic target legs.

`BindingTarget` may remain the stable address for source slots where it is more
precise than `PropertyTarget` (for example a corner or one shadow axis), but every
policy must map to a canonical `PropertyTarget`. The property schema already
declares which properties are bindable
([`schema.ts:117`](../../packages/engine/src/nodes/propertySchema/schema.ts#L117));
the new policy should deepen this schema instead of maintaining independent
compatibility and write switches.

### 2. One pure preparation primitive

Introduce an engine-level pure operation conceptually shaped as:

```ts
preparePropertySource({
  bindingTarget,
  authoredSource,
  resolutionSnapshot,
  baseFontSize,
}): PreparedPropertySource | BindingError
```

The successful result contains canonical property edit leg(s), resolved typed
values, and normalized `ValueSource` metadata. It performs no scene mutation.
The existing `resolveNumericBindingSource` is a narrow proof of this shape
([`resolveNumericBindingSource.ts:15`](../../packages/engine/src/variables/binding/resolveNumericBindingSource.ts#L15));
the target form must cover color, boolean, string, tagged text units, and
composites as well as numbers.

### 3. One semantic edit intent

Add a single semantic intent such as:

```ts
{
  kind: 'set-property-source',
  target: SceneTarget,
  binding: BindingTarget,
  source: ValueSource | null,
}
```

The Workspace layer supplies the current resolution snapshot, calls the pure
preparation primitive, and hands the resulting value + source to the existing
property edit planner. A picker selection is simply a pure-reference source;
typing `{token.path}` produces the same intent. Clearing or replacing a binding
uses the same operation with `null` or a literal source.

This replaces the UI's current coordination of "ordinary setter plus separate
binding intent". It also prevents a valid source entry with a failed property
write, or a materialized property with missing source ownership.

### 4. Propagation invokes the same prepared edit

Keep both reverse indexes, but index a generalized consumer address rather than
only a direct node:

```text
Token path -> { page, scene target, binding target }
```

The consumer can address a direct node or an instance override. When Tokens,
active Themes, selected Sets, or base font size change, Workspace computes the
affected Token closure, prepares each stored source through the same policy, and
applies the resulting semantic writes in the same action as the Token mutation.

This preserves current strengths:

- bounded lookup instead of scanning the document;
- transitive dependency propagation;
- per-node Theme overrides;
- one undo step for Token edit plus all derived values;
- renderer-ready scene values.

It also closes the current instance-override blind spot.

### 5. UI is an adapter only

The Tokens panel, picker, Properties field, Advanced Token Manager, and future
automation should submit the same domain commands. None should call
`writeValueSourceEntries`, `resolveAndWriteSource`, or a component-specific
setter directly.

## Verification plan

### Domain and integration tests (exhaustive, fast)

1. A table-driven policy suite for every binding target: accepted Token types,
   units, ranges, resolved Property type, and rejection without writes.
2. One contract matrix that runs the same source through three callers—typed
   source, picker-style pure reference, and propagation—and compares the prepared
   edits byte-for-byte.
3. Workspace integration tests proving one atomic action updates both source
   ownership and materialized value, including undo/redo.
4. Consumer-index tests for direct nodes, instance roots, instance descendants,
   expressions with multiple references, and transitive Token dependencies.
5. Component interaction tests proving that applying a Token creates the correct
   instance override, a Token edit updates that override, and unrelated component
   inheritance remains live.

The repository already contains most fixture ingredients in
[`propagateValueSources.test.ts`](../../packages/workspace/__tests__/operations/propagateValueSources.test.ts),
[`editIntents.test.ts`](../../packages/engine/__tests__/operations/editIntents.test.ts),
and
[`VariableLiveEditProjection.test.ts`](../../packages/client/product/__tests__/editor/core/workspace/VariableLiveEditProjection.test.ts).

### Minimal public E2E golden path

Use one maintained `it(...)` for the high-value user journey; keep the exhaustive
matrix below E2E. Run it on web and macOS embedded, because it exercises DOM UI
and in-app input rather than native integration. This follows the profile rule in
[`e2e/README.md:83`](../../e2e/README.md#L83).

Suggested flow from the `empty` scenario:

1. Create and select one rectangle.
2. Open Tokens. Confirm the empty state, then create a **Sizing** Token
   `card.size = 4rem`; this simultaneously verifies lazy creation of the default
   `Global` Set.
3. Bind **Width** through the picker to `card.size`.
4. Enter `{card.size}` directly into **Height**.
5. Assert both Properties show the same resolved value and both binding pills
   identify `card.size`.
6. Edit the Token to `5rem` in the Tokens panel.
7. Assert Width and Height both update without reselecting the layer. This single
   step crosses Token CRUD, both assignment entry points, dependency indexing,
   resolution, propagation, and Properties refresh.
8. Replace Height with a plain number, then edit the Token once more. Assert Width
   follows and Height does not. This verifies detach/ownership rather than only
   coincidental equality.
9. Undo once and assert the last Token edit plus its propagated Width return
   together; redo and assert both return.

Do not add Themes, Set precedence, composites, every Token type, or component
instances to this golden path. They increase runtime and failure ambiguity. Cover
them with focused integration tests, and add a second E2E only if the Themes/Sets
UI itself needs a public navigation contract. The repository's E2E authoring
rules prefer observable surfaces, waits, and one independently reportable
behavior per `it` ([`e2e/README.md:275`](../../e2e/README.md#L275)).

## Rejected alternatives

### Reuse component inheritance wholesale

Rejected because component inheritance is a fixed structural relationship with
absence-based overrides; Token references form a general graph, may appear in
expressions, and have Theme/Set resolution context. Reusing the mechanism would
either lose Token semantics or turn component resolution into an unnecessary
general dependency engine.

### Store only resolved values

Rejected because Token identity, expressions, units, rename support, and future
propagation would be lost. Current tests intentionally preserve authored source
metadata.

### Store only sources and resolve lazily everywhere

Rejected for this change because the current renderer, scene snapshots, text
model, and component overrides consume materialized values. It would expand the
scope substantially while discarding the already tested bounded propagation
indexes.

### Keep multiple entry paths and only share parsing helpers

Rejected because the current defect class is orchestration and ownership, not
only parsing. Shared parsing would still allow picker, typed entry, instance
override, and propagation to write different state.


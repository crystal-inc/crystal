# Tokens domain model and Properties integration

Status: Draft for product review  
Scope: Parent specification; implementation tickets are derived later  
Context policy: This document is an implementation specification, not durable product context

## 1. Outcome

Crystal uses the standard product vocabulary **Tokens**, **Token Sets**,
**Themes**, and **Theme Groups** throughout the product and codebase. The basic
Tokens panel provides a simple Set-and-type-oriented workflow, while the
advanced manager remains available for deeper library management.

Every Token value shown as applicable to a Property must work through the same
binding contract whether it is selected from a picker, entered as a source, or
re-evaluated after a Token, Set, or Theme change. Authored sources remain
editable and renderer-ready values remain materialized in the scene.

The type system is defined by one generic, engine-owned registry. Adding a Token
type that uses existing value primitives is primarily one configuration change,
not a coordinated change across independent switches and maps.

## 2. Goals

1. Replace Variable-oriented product and code terminology with Token-oriented
   terminology.
2. Remove the simple/amateur type funnel and persisted Token scopes.
3. Make the basic left-panel experience follow the domain hierarchy: Themes
   (per Theme Group), Token Sets, then Tokens grouped by concrete type.
4. Preserve the advanced manager as the advanced surface over the same domain
   model.
5. Preserve all currently implemented Token types and supported authored value
   syntax unless a behavior is explicitly identified as invalid.
6. Make Token types declarative and exhaustively registered.
7. Make the Token-to-Property compatibility contract explicit and testable.
8. Unify picker application, typed Property sources, and propagation.
9. Preserve Token bindings across recoverable resolution or compatibility
   failures and recover automatically when the source becomes valid again.
10. Cover the public behavior with short, high-signal E2E journeys and cover the
    full matrix with fast engine and integration tests.

## 3. Non-goals

- Introducing new Token types during this change.
- Allowing users or plugins to define new Token types at runtime.
- Designing a new component library or adding bespoke UI primitives when an
  existing primitive is sufficient.
- Rebuilding the renderer around lazily evaluated Token sources.
- Supporting CSS-like parent-relative percentages for geometry before the
  layout model defines that behavior explicitly.
- Giving `em` a local-font-relative meaning; `em` and `rem` continue to use the
  document base font size for now.
- Introducing a new mixed-range Token binding model for text. A text binding is
  advertised only at an ownership granularity that initial apply and later
  propagation can both preserve consistently.
- Migrating or preserving pre-release Variable data. The application is treated
  as if this model existed from day zero.
- Writing any decision from this specification to `CONTEXT.md` before the
  implementation is complete, verified, and separately approved by the user.

## 4. Canonical terminology

The following names are used in UI, domain APIs, persisted structures, tests,
and documentation within this feature:

| Previous name         | Canonical name |
| --------------------- | -------------- |
| Variable              | Token          |
| VariableId            | TokenId        |
| VariableType          | TokenType      |
| VariableSet           | TokenSet       |
| VariableMode          | Theme          |
| VariableCollection    | ThemeGroup     |
| VariableStore         | TokenStore     |
| VariableModeOverrides | ThemeOverrides |

The change is a direct rename and model cleanup. It does not introduce aliases,
migration readers, compatibility DTOs, or dual terminology.

## 5. Domain model

### 5.1 Token

A Token is one definition owned by exactly one Token Set. It contains:

- stable `TokenId`;
- owning `TokenSetId`;
- dotted path;
- concrete `TokenType`;
- authored value;
- optional description.

A Token does not contain scopes or per-Token applicability metadata.
Applicability belongs to the static definition of its Token type.

The path is unique inside one Token Set. Definitions at the same path in
different Token Sets are independent and may have different types.

The full dotted path remains the Token identifier and authoring syntax. Dots
derive the existing nested presentation, for example `color.brand.primary`
appears under the synthetic `color` and `brand` folders. These folders do not
become persisted domain entities and do not change reference syntax.
Existing coexistence, collapse, and folder-rename behavior of the derived tree
is preserved.

### 5.2 Token Set

A Token Set owns an ordered collection of Tokens. Token Sets have one global,
canonical order in the TokenStore. This order determines the cascade.

The Token Set name retains the existing slash-separated hierarchy. For example,
`Brand/Dark` is displayed as the `Dark` Set under the synthetic `Brand` folder.
Slash folders are presentation derived from the full Set name; they are not
Theme Groups, do not receive identities of their own, and do not alter the
canonical order of the actual Sets.
Existing coexistence, collapse, and folder-rename behavior of the derived Set
tree is preserved.

A Token Set has one effective status:

- `enabled`: participates in direct use and reference resolution;
- `source`: participates in reference resolution but its Tokens are not offered
  for direct binding; the product label is **Reference only**;
- `disabled`: does not participate in direct binding or reference resolution.

When several participating Token Sets define the same path, the last Token Set
in canonical order supplies the complete effective Token definition, including
its type and value.

### 5.3 Theme and Theme Group

A Theme is a named Set-status configuration. Each Theme belongs to exactly one
Theme Group and declares the status of the Token Sets it selects.

At most one Theme is active in each Theme Group. Multiple Theme Groups may
therefore contribute active Themes at the same time. Active Themes contribute a
union of Token Set statuses; Theme order never determines the Token cascade.
The canonical Token Set order remains the only cascade order.

The status union is capability-based and independent of Theme Group ordering.
For the same Set, `enabled` wins over `source`, and `source` wins over
`disabled`. Therefore a Set remains directly usable when any active Theme
enables it, remains reference-only when none enables it but at least one marks
it as `source`, and is disabled otherwise.

The TokenStore persists active selection as:

```text
ThemeGroupId -> ThemeId
```

Manually changing a Token Set status clears all active Themes. The resulting
Set statuses are explicit; the product does not introduce a synthetic
`Custom` Theme.

### 5.4 Empty document and lazy Global Set

A new document contains no Token Set.

Creating the first Token without a selected Token Set is one atomic operation:

1. create a Token Set named `Global`;
2. make it the selected Set;
3. create the Token in that Set.

Failure of any step writes nothing. Undo removes both the first Token and the
implicitly created Set in one action. No empty `Global` Set is created merely
by opening the Tokens panel.

### 5.5 Theme overrides on scene nodes

A scene node may override the active Theme for a Theme Group. Resolution uses
the nearest applicable override in the node ancestry, then falls back to the
document-level active Theme.

Initial binding and later propagation must use the same effective Theme
snapshot for the target node. A binding must not be materialized under the
global Theme and silently change on the next propagation pass.

## 6. Token type registry

### 6.1 Registry contract

The engine owns one closed, compile-time exhaustive Token type registry. The
registry is the source of truth for:

- stable type key;
- product label, icon key, and ordering;
- atomic or composite value structure;
- field definitions and cardinality;
- accepted authored literals, units, references, modifiers, and functions;
- validation and normalization;
- optional default value;
- required `appliesTo` list of canonical Property contract identifiers;
- optional standard import/export mapping;
- a neutral authoring schema from which the client can choose existing inputs.

The raw registry is not a general client API. Callers use a small domain
interface such as:

```ts
interface TokenDomain {
  readonly types: readonly TokenTypeSummary[];
  create<Type extends TokenType>(type: Type): TokenDraft<Type>;
  prepare<Type extends TokenType>(
    input: TokenInput<Type>,
    context: TokenResolutionContext,
  ): Result<PreparedToken<Type>, TokenError>;
  forProperty(target: PropertySourceTarget): PropertyTokenContract | null;
}
```

`create` returns a draft. If a type has no `defaultValue`, the draft remains
incomplete until the user supplies a valid value. An incomplete draft cannot be
persisted.

### 6.2 Example definition

```ts
sizing: defineTokenType({
  label: 'Sizing',
  value: numericValue({
    units: ['unitless', 'px', 'rem', 'em', '%'],
    functions: ['reference', 'arithmetic'],
  }),
  appliesTo: [
    'geometry.width',
    'geometry.height',
    'layout.minWidth',
    'layout.maxWidth',
    'layout.minHeight',
    'layout.maxHeight',
  ],
  defaultValue: '0px',
  standard: { dtcgType: 'dimension' },
});
```

`appliesTo` is static code configuration for the Token type. It is not stored
on individual Tokens, is not editable by the user, and is not a replacement
name for scopes.

The optional `standard` metadata is used only by import/export adapters. A type
without a standard equivalent may omit it.

### 6.3 UI derivation

The client interprets the registry's neutral authoring schema using existing UI
primitives such as text inputs, numeric/source inputs, selects, toggles, and the
color picker. Ordinary new types that compose existing value primitives do not
require a new React component.

A custom renderer is permitted only when a value requires a genuinely new
interaction that cannot be expressed with existing primitives. The renderer is
an adapter for a reusable value shape, not a switch branch dedicated to one
Token type.

React components and scene mutation callbacks do not belong in the engine
registry.

### 6.4 Initial Token type catalog

The registry contains all 24 currently implemented concrete types:

```text
color, number, boolean, string, dimension, opacity, sizing, spacing,
borderRadius, borderWidth, fontSize, lineHeight, letterSpacing,
paragraphSpacing, paragraphIndent, fontFamily, fontWeight, textCase,
textDecoration, asset, other, typography, boxShadow, border
```

There is no separate general-type creation funnel. `Combination`, `Option`, and
similar shallow grouping labels are not Token types and do not appear in the
creation model.

Every registered type appears exactly once in the product ordering. A type may
have an empty `appliesTo` list when it is currently authoring/reference-only,
but it remains available and round-trippable.

The basic panel and advanced manager expose this same complete catalog of 24
types in the same registry order. They differ in management depth, not in the
type system or type grouping.

### 6.5 Baseline applicability families

The exact target identifiers live in `appliesTo`, but the initial registry must
cover at least the following existing behavior and known missing consumers:

| Token type         | Property families                                                           |
| ------------------ | --------------------------------------------------------------------------- |
| `color`            | fill paint, stroke paint, effect color                                      |
| `number`           | compatible numeric, dimension-family, opacity, and rotation Properties      |
| `boolean`          | visibility                                                                  |
| `string`           | text content                                                                |
| `dimension`        | supported length-like geometry, layout, border, effect, and text Properties |
| `opacity`          | layer, fill, and stroke opacity where the Property exists                   |
| `sizing`           | width, height, and min/max size                                             |
| `spacing`          | position, auto-layout gap/padding, and effect dimensions where applicable   |
| `borderRadius`     | uniform and individual corner radii                                         |
| `borderWidth`      | stable individual stroke/border widths                                      |
| `fontSize`         | text font size                                                              |
| `lineHeight`       | text line height                                                            |
| `letterSpacing`    | text letter spacing                                                         |
| `paragraphSpacing` | text paragraph spacing                                                      |
| `paragraphIndent`  | text paragraph indent                                                       |
| `fontFamily`       | text font family                                                            |
| `fontWeight`       | text font weight                                                            |
| `textCase`         | text case                                                                   |
| `textDecoration`   | text decoration                                                             |
| `typography`       | complete typography projection                                              |
| `boxShadow`        | complete one-or-many shadow projection                                      |
| `border`           | complete border projection, including color, width, and style               |

`asset` and `other` retain their authored and serialized behavior. They are not
advertised for direct Property binding until a real Property contract exists.

## 7. Property source contracts

### 7.1 One compatibility truth

`NODE_PROPERTY_SCHEMA` is deepened from a `bindable` flag to a complete source
contract for every bindable Property. A Property contract defines:

- canonical Property identifier;
- resolved value kind;
- allowed authored units and functions at that target;
- range and semantic constraints;
- required runtime evaluation context;
- materialization strategy;
- source ownership and storage granularity;
- composite projections, when applicable.

The Token type's `appliesTo` array is the only Token-type-to-Property list. A
Property contract does not maintain a second accepted-Token-types list. A
registry compiler cross-references both catalogs and fails when:

- `appliesTo` references a missing Property contract;
- the Token resolved value cannot satisfy the Property value kind;
- a bindable Property has no source contract;
- a composite projection references an absent or incompatible leg.

Picker filtering, autocomplete, apply menus, typed inputs, and propagation use
the compiled contract. They do not maintain separate compatibility switches.

### 7.2 Authored source and materialized value

The canonical binding representation keeps two related values:

1. the authored source, including literal units, expressions, references, and
   modifiers;
2. the materialized scene value consumed by renderers and layout.

The materialized value is derived cache, not a replacement for the authored
source. Token changes, Set/Theme changes, base-font-size changes, and dependency
changes re-evaluate the authored source and update the materialized value.

The implementation is not required to remove conversion. It is required to
make conversion target-aware, deterministic, and shared by every caller.

### 7.3 One preparation operation

The engine provides one pure preparation operation equivalent to:

```ts
preparePropertySource({
  sceneTarget,
  propertyTarget,
  authoredSource,
  tokenSnapshot,
  environment,
}): Result<PreparedPropertySource, PropertySourceError>
```

A successful result contains:

- normalized source metadata;
- referenced Token dependencies;
- resolved typed value;
- one or more canonical Property edits;
- collection/range identity required to repeat the edit later.

The operation performs no scene mutation.

The following callers must invoke the same operation:

- selecting a Token in a Property picker;
- typing a literal, expression, or `{token.path}` in Properties;
- applying a Token from the basic or advanced Tokens surface;
- propagation after Token edits;
- propagation after Theme or Set changes;
- propagation after environment changes such as base font size.

### 7.4 One atomic Workspace edit

Workspace exposes one semantic operation equivalent to
`set-property-source`. It prepares the source, plans direct-node versus instance
override ownership through the canonical edit planner, and writes the source
metadata plus materialized Property edits atomically.

An operation either writes the complete source and all value legs or writes
nothing. Composite Tokens cannot leave partial bindings or partially updated
values.

Replacing a bound Property with a plain manual value detaches its source unless
the editor is explicitly editing the authored source itself.

### 7.5 Propagation and dependency indexes

The reverse consumer index addresses both direct nodes and instance-owned
Property overrides:

```text
Token path -> page + scene target + property/source target
```

Propagation uses the transitive Token dependency graph and updates only affected
consumers. It must not scan the whole document for each Token change.

The Token mutation and all successfully derived Property updates form one undo
action. A failed consumer is recorded as invalid without preventing unrelated
valid consumers from updating.

### 7.6 Recoverable invalid bindings

A binding can become invalid because its effective Token is missing, cyclic,
malformed, incompatible with the Property, missing required evaluation context,
non-finite, or outside the Property range.

When this happens:

- preserve the authored binding;
- preserve the last valid materialized Property value;
- expose a stable error state at the Property binding;
- do not report a successful apply;
- automatically retry when a relevant Token, Set, Theme, or environment value
  changes;
- clear the error after a successful re-evaluation.

This behavior applies equally to direct nodes and instance overrides.

## 8. Units, expressions, and target semantics

### 8.1 Preserved authoring features

The registry preserves all currently supported authored forms:

- unitless numbers;
- `px`;
- `rem`;
- `em`;
- `%`;
- Token references;
- currently supported arithmetic and functions;
- currently supported color modifiers;
- atomic and composite references.

Support is declared per value schema rather than assumed for every numeric type.
The registry is the canonical function inventory; parser, validation, UI hints,
and tests derive from it.

### 8.2 `rem` and `em`

Both units currently resolve against the document base font size. The unit is
preserved in authored metadata even when the scene receives a numeric value.
The evaluation policy is configurable so `em` may gain a different semantic in
a future change without changing caller APIs.

### 8.3 Percent

Percent is a normalized ratio: `50%` resolves to `0.5` when used as a ratio.
This supports expressions such as a 50% Token multiplied by a 100px Token.

A raw percentage may bind directly only to a Property contract with an explicit
percentage basis, such as opacity or relative line height. Geometry, position,
gap, padding, radius, and similar length Properties reject raw percentages
until the layout domain supports an explicit parent-relative basis.

The rejection does not remove percent authoring: percentage Tokens remain valid
for references, expressions, modifiers, and Properties with a defined basis.

### 8.4 Range and semantic constraints

The Property contract, not the input component, enforces constraints. The same
constraints therefore apply to picker binding and propagation as to typed input.
Examples include:

- opacity in `[0, 1]` after normalization;
- non-negative radius;
- finite geometry values;
- supported text-unit tagged values;
- valid enum values for text case, decoration, border style, and shadow type.

## 9. Composite Token requirements

Composite Token preparation returns an atomic edit plan covering every present
part. Missing optional parts do not create phantom bindings.

Required behavior:

- Typography preserves line-height and letter-spacing units and includes every
  supported optional part, including paragraph indent.
- Border applies color, width, and style together.
- Box Shadow applies shadow type, color, x, y, blur, spread, optional blend
  mode, and all entries of a multi-shadow value.
- Color modifiers follow references and survive initial apply and propagation.
- Collection-backed edits retain stable item identity; two strokes or effects
  cannot collide because they occupy the same side/aspect.

If a target cannot represent the complete composite, the registry does not
advertise that application or returns a clear incompatibility before writing.

## 10. Tokens user experience

### 10.1 Basic left panel

The default Tokens surface is the left editor panel. From top to bottom it
contains:

1. Themes section, with the active Theme shown per Theme Group and existing CRUD
   actions. Themes are chosen through the existing selection primitive, so many
   Themes stay usable without expanding them inline;
2. Token Sets section, in canonical cascade order;
3. Tokens for the selected Set, grouped by concrete Token type in registry
   order.

Each concrete type group has an add action. Empty groups remain visible so a new
user can discover the available Token types. The surface does not show the
removed general/amateur buckets or scopes.

The panel uses existing controls, menus, rows, modals, inputs, and drag
primitives. This specification changes information architecture and behavior,
not the visual component system.

### 10.2 Token Set status interactions

- Clicking the Set's status control toggles `enabled` and `disabled`; clicking
  the Set row may continue to select the Set without changing status.
- The status control's context menu offers **Reference only** (`source`).
- The same status semantics and actions are available in the basic panel and
  advanced manager.
- Manually changing any Set status clears active Themes.
- Reordering Sets changes cascade priority immediately and propagates affected
  bindings.

### 10.3 Theme interactions

- Selecting a Theme replaces only the active Theme in its Theme Group.
- Selecting Themes in different groups produces the union of their Set
  selections.
- Removing the active Theme for a group leaves that group without an active
  Theme.
- Editing a Theme updates affected Set statuses and propagates bindings.
- Deleting a Theme removes its active selection wherever selected.
- Deleting a Token Set removes its references from all Themes atomically.

### 10.4 Token CRUD

Both surfaces operate on the same TokenStore commands and validation:

- create;
- edit path, description, and value;
- duplicate;
- move between Sets;
- delete;
- reorder where supported;
- rename with reference rewriting.

Renaming a Token rewrites references in Tokens, direct Property sources, and
instance override sources atomically. Duplicate paths in one Set are rejected
before mutation.

### 10.5 Advanced Token Manager

The advanced manager is a **floating, draggable modal** with approximately its
current information density and advanced management affordances. It consumes the
same registry, Store commands, Set status behavior, compatibility contracts, and
value editors as the basic panel.

It is reached only by EXPANDING the basic panel: the left aside hosts the basic
panel, and its "Open in manager" control opens the modal. The modal is bounded so
it cannot be dragged substantially off-screen — a fixed share of it always stays
grabbable.

Orphaned duplicate routes and the shallow amateur creation mode are removed.
There is one basic surface and one advanced surface, not multiple partially
independent implementations. A *docked* advanced surface is not a second
implementation of this one — it is the same surface in a form we do not ship.

## 11. Persistence and import/export

Canonical persisted names follow the Token terminology. No migration or legacy
Variable reader is required. Fixtures, snapshots, and collaboration tests are
updated directly to the day-zero model.

Native and DTCG-compatible import/export use the registry's value schemas and
optional standard mappings. Requirements:

- every supported native Token type round-trips without losing its concrete
  type, fields, units, modifiers, or references;
- standard types map through declared metadata rather than scattered switches;
- internal concrete types sharing one standard base type preserve their exact
  type through Crystal metadata where necessary;
- unknown, ambiguous, malformed, or unsupported values produce structured
  import diagnostics rather than unsafe casts;
- scopes are neither persisted nor emitted;
- Themes, Theme Groups, Set order, Set statuses, and active Themes round-trip.

## 12. Errors and observability

User/data errors are structured results, not exceptions. Stable categories
include:

- invalid source;
- missing reference;
- reference cycle;
- reference type mismatch;
- incompatible Property;
- unsupported unit or function;
- missing percentage basis;
- non-finite result;
- out-of-range result;
- duplicate path;
- stale source or missing destination.

Invalid registry definitions are programmer errors and fail during development
or registry compilation. Diagnostics must identify the Token type, Property
contract, and offending field.

## 13. Verification strategy

### 13.1 Registry contract tests

Tests fail when:

- any `TokenType` is missing or duplicated;
- ordering or labels are maintained outside the registry;
- a default value does not validate;
- an `appliesTo` identifier is missing;
- a Property cannot materialize a type that claims to apply to it;
- a composite field references a missing type or contract;
- DTCG aliases or mappings are ambiguous without an explicit policy;
- a bindable Property lacks a source contract.

### 13.2 Token type × Property × value matrix

A table-driven engine suite covers every registered `appliesTo` combination and
representative rejected combinations. For numeric contracts it covers all
declared units, functions, ranges, direct references, transitive references,
and expressions.

The same source fixtures are prepared through picker-style reference, typed
Property source, and propagation entry points. Their resulting edit plans and
errors must be equivalent.

### 13.3 Property-based tests

Use `fast-check` with `fc.assert(fc.property(...))` for:

- parser/formatter round-trips;
- native and standard serialization round-trips;
- TokenStore ordering and ownership invariants;
- Theme union and single-active-per-group invariants;
- Theme status-union precedence (`enabled` > `source` > `disabled`);
- dependency graphs, aliases, rename rewriting, and cycle isolation;
- registry-derived composite schemas and optional fields.

Generated cases are bounded and deterministic under a reported seed/path.

### 13.4 Workspace integration tests

Cover:

- atomic source plus materialized-value writes;
- no partial write on preparation failure;
- undo/redo of first-Token-plus-Global creation;
- direct node, instance root, and instance descendant ownership;
- indexing and propagation of instance override sources;
- node Theme overrides on initial binding and propagation;
- last-valid-value retention and automatic recovery;
- multi-shadow and complete composite fanout;
- text binding ownership consistency between initial apply and propagation;
- Set reorder and Theme/Set changes in one undoable action.

### 13.5 Short E2E journeys

1. **Core lifecycle:** start empty, create a shape, create a Sizing Token and
   lazy `Global`, bind Width from the picker, bind Height through `{token}`,
   rename the Token, edit its value, verify both Properties update, detach one
   Property, then verify undo/redo.
2. **Themes, Sets, and recovery:** switch a Theme, verify Set statuses and a
   bound value, manually toggle a Set and verify active Themes clear, set a Set
   to source-only, verify its Token is hidden from direct picker but resolves as
   an alias, break a dependency, verify last-good value plus error, restore it,
   and verify automatic recovery.
3. **Component instance ownership:** bind an instance or instance-descendant
   Property, edit the Token, and verify the correct override updates while the
   main component and siblings remain unchanged.
4. **Advanced/composite smoke:** open the advanced manager, apply one Typography
   or Box Shadow Token, edit it there, and verify all represented parts update
   and render together.
5. **Persistence:** create and bind a Token, reload the document, verify source
   and materialized value, edit the Token, and verify propagation still works.

Each E2E journey uses the shortest setup that proves its contracts. Exhaustive
combinations remain in engine and integration suites.

## 14. Acceptance criteria

The parent change is complete when:

1. User-facing and canonical code terminology uses Token, Token Set, Theme, and
   Theme Group without compatibility aliases.
2. The simple/amateur type funnel and persisted scopes are removed.
3. The basic panel follows Themes (per Theme Group) → Token Sets → concrete
   Token types.
4. Dot-separated Token paths and slash-separated Token Set names retain their
   existing derived folder presentation without new persisted folder entities.
5. The advanced manager remains functional over the same commands and schemas,
   and both surfaces expose the same complete 24-type catalog.
6. An empty document creates `Global` only with its first Token, atomically.
7. Set status, Theme union, active Theme, manual override, and cascade rules
   match this specification.
8. The 24 existing Token types are registered once and all product surfaces
   derive their ordering, labels, value schema, and creation behavior from the
   registry.
9. Every advertised Token-to-Property pair works for picker, typed source, and
   propagation; unsupported pairs are not advertised.
10. Properties preserve authored sources and materialize values through one
    target-aware operation.
11. Direct nodes and instance overrides both propagate correctly.
12. Invalid bindings retain their source and last valid value, show an error,
    and recover automatically.
13. `px`, `rem`, `em`, `%`, references, supported expressions, modifiers, and
    composites retain their declared semantics.
14. Raw percentages are rejected for Properties without an explicit basis.
15. Composite Tokens apply completely, preserve units and fields, and never
    leave partial bindings.
16. Native and standard import/export round-trip the supported model without
    scopes or Variable compatibility structures.
17. The five E2E journeys pass and the full registry/Property matrix is covered
    by fast tests.
18. Existing related functionality is not removed merely because a current UI
    or write-back path is incomplete; it is either made contract-compliant or
    explicitly retained as authoring/reference-only when no Property contract
    exists.

## 15. Ticketing boundary

This document is the single parent specification. It intentionally does not
assign ticket numbers or execution order. Ticket decomposition happens only
after this specification is approved and must preserve its cross-cutting
contracts, especially:

- one Token type registry;
- one Token-to-Property compatibility truth;
- one preparation operation;
- one atomic Workspace write path;
- one shared behavior across basic and advanced surfaces.

No child ticket may introduce a temporary second model that becomes a new
source of truth.

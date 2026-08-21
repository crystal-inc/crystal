# Token type consistency across Sets and Themes

Status: research note, not a product decision or implementation plan.

## Answer

The same token path does **not** need to have one globally fixed type in current
Crystal or Penpot. Both select the complete token definition from the last
active Set that defines the path, so the winning definition also supplies its
type. Tokens Studio documents same-name **and same-type** tokens as the correct
structure for switchable Themes, but its current local merge implementation is
not an enforcement boundary: it matches by name and normally replaces the whole
token with the later definition.

In short, there are two different statements:

- **What the storage/resolver permits:** all three implementations can contain
  same-name definitions in different Sets; Crystal and Penpot demonstrably let
  the winning Set determine the effective type, while Tokens Studio's merge is
  also name-based rather than type-keyed.
- **What Tokens Studio recommends for reliable theming:** the definitions should
  have identical names and types, with only their values differing.

## Facts

### Crystal

- Type belongs to each `Variable` record, alongside its path and value. A
  `VariableSet` contains independent records; there is no separate path-level
  contract object. See
  [`packages/engine/src/variables/types.ts:238-262`](../../packages/engine/src/variables/types.ts#L238).
- Write preflight rejects duplicate paths **inside the destination Set**, but it
  does not compare a definition's type with definitions at the same path in
  other Sets. See
  [`packages/engine/src/variables/ops/variableOps.ts:92-127`](../../packages/engine/src/variables/ops/variableOps.ts#L92).
- Resolution walks Sets in canonical order. Each later active/source Set writes
  its complete `Variable` into the flat context under the path, replacing the
  earlier record without a type-consistency check. Therefore last Set wins for
  both value and type. See
  [`packages/engine/src/variables/ResolutionCache.ts:325-355`](../../packages/engine/src/variables/ResolutionCache.ts#L325)
  and the direct lookup equivalent at
  [`ResolutionCache.ts:294-312`](../../packages/engine/src/variables/ResolutionCache.ts#L294).
- A conflict is currently defined as multiple records with the same path
  **within one Set**, not as different types across Sets. This follows from the
  per-Set candidate lookup in the same resolver code.

**Current behavior:** different types at one path across Sets are permitted;
the last active/source Set determines the effective token definition and type.
Changing Themes can therefore change the effective type of a path.

### Penpot

- Official documentation says names must be unique within the current Set, but
  the same name may be created in another Set. It describes the cascade solely
  by name: the Set appearing last overrides earlier definitions. It does not
  impose a same-type condition. See the official
  [Design Tokens guide](https://help.penpot.app/user-guide/design-systems/design-tokens/).
- In the official source, a `Token` owns its `type`, while a `TokenSet` indexes
  complete token records by token name. See
  [`tokens_lib.cljc:59-89`](https://github.com/penpot/penpot/blob/ba235f46c917c27ea9e972c69d9ce83150a307f7/common/src/app/common/types/tokens_lib.cljc#L59-L89)
  and
  [`tokens_lib.cljc:180-185,251-297`](https://github.com/penpot/penpot/blob/ba235f46c917c27ea9e972c69d9ce83150a307f7/common/src/app/common/types/tokens_lib.cljc#L180-L297).
- Penpot derives active tokens by iterating active Sets in library order and
  merging their name-indexed token maps. Clojure's `merge` replaces the earlier
  map value at a duplicate key with the later complete `Token` record; no type
  comparison occurs. See
  [`tokens_lib.cljc:1329-1353`](https://github.com/penpot/penpot/blob/ba235f46c917c27ea9e972c69d9ce83150a307f7/common/src/app/common/types/tokens_lib.cljc#L1329-L1353).
- Penpot's tests explicitly state that Theme order is irrelevant: active Themes
  contribute a union of Sets, and library Set order determines the winner. See
  [`tokens_lib_test.cljc:629-637`](https://github.com/penpot/penpot/blob/ba235f46c917c27ea9e972c69d9ce83150a307f7/common/test/common_tests/types/tokens_lib_test.cljc#L629-L637)
  and
  [`tokens_lib_test.cljc:682-689`](https://github.com/penpot/penpot/blob/ba235f46c917c27ea9e972c69d9ce83150a307f7/common/test/common_tests/types/tokens_lib_test.cljc#L682-L689).

**Current behavior:** the path/name selects a complete token definition. A later
active Set can replace both value and type. This is allowed by the model and is
not treated as a conflict.

### Tokens Studio

- Official guidance for Themes that switch says the participating Sets should
  contain identical token names **and types**; values may differ. See
  [Themes that switch](https://docs.tokens.studio/manage-themes/simple-switch-guide).
- Official Set documentation says same-name tokens in different Sets are the
  basis of theming and the lowest enabled Set wins. See
  [Token Sets](https://docs.tokens.studio/manage-tokens/token-sets/).
- The current official plugin source orders selected Sets, then finds collisions
  by `token.name` only. In the normal case it replaces the entire earlier token
  with the later token, including `type`; it does not reject a different type.
  See
  [`tokenHelpers.ts:39-92`](https://github.com/tokens-studio/figma-plugin/blob/246098691ff74cc638d8749fed8ac2f146b75e45/packages/tokens-studio-for-figma/src/utils/tokenHelpers.ts#L39-L92).
- An exception exists for object-valued tokens: selected object definitions can
  be shallow-merged while the later token supplies the outer record and type.
  This further shows that the merge function itself is not a type-consistency
  validator. Set ordering is built at
  [`getTokenSetsOrder.ts:6-25`](https://github.com/tokens-studio/figma-plugin/blob/246098691ff74cc638d8749fed8ac2f146b75e45/packages/tokens-studio-for-figma/src/utils/getTokenSetsOrder.ts#L6-L25).

**Current behavior vs supported authoring contract:** the implementation can
merge/replace different-type definitions by name, but the documented supported
Theme structure requires matching types. A different-type collision should be
treated as outside Tokens Studio's recommended theming contract, even if local
resolution produces a winner.

## Recommendation for Crystal's day-zero model

Allow the same path to have different concrete types in different Sets, matching
Penpot and Crystal's existing record model. Define the contract explicitly:

1. A token definition belongs to exactly one Set and owns its path, type, value,
   description, and identity.
2. Path uniqueness is enforced within a Set only.
3. Active Themes contribute a union of Sets; Theme order does not establish
   override priority.
4. Canonical Set order establishes the cascade; the last participating Set that
   defines a path supplies the entire effective token, including its type.
5. A different type at the same path is not a library conflict. It can, however,
   make an existing Property binding incompatible after a Theme/Set change.
   That consumer should enter the already-proposed recoverable invalid-binding
   state: preserve the binding and last valid materialized value, expose the
   error, and recover automatically when the effective token becomes compatible.

This preserves the flexibility the user requested without pretending that a
Theme switch from Color to Number is safe for every consumer. The generic token
type registry and the Property compatibility matrix should validate the
**effective definition**, rather than imposing a global type contract on a path.

# Shared Distributed Values Design

## Goal

Represent a value applied uniformly, per side, or per corner with one shared,
property-neutral vocabulary. Stroke weight and corner radius must use the same
`uniformValue()` constructor instead of encoding the uniform case differently.

## Decision

`@repo/shared` owns the structural value branches and their constructors:

```ts
type UniformValue<T> = { readonly kind: 'uniform'; readonly value: T };
type PerSideValue<T> = { readonly kind: 'per-side'; readonly values: EdgeValues<T> };
type PerCornerValue<T> = {
  readonly kind: 'per-corner';
  readonly values: CornerValues<T>;
};

uniformValue(value)
perSideValue(values)
perCornerValue(values)
```

`CornerValues<T>` uses explicit `topLeft`, `topRight`, `bottomRight`, and
`bottomLeft` fields. The canonical scene model therefore has no positional
tuple whose ordering must be remembered.

`StrokeWeight` becomes `UniformValue<number> | PerSideValue<number>`.
`CornerRadius` becomes `UniformValue<number> | PerCornerValue<number>`, and
`CornerRadiusComponent.cornerRadius` stores that type.

Domain helpers remain responsible for domain meaning: stroke bounds and edge
reads stay in `@repo/paint`; corner expansion, visual ordering, and renderer
conversion stay with the engine/renderer. Only construction and structural
distribution are shared.

## Boundaries

- Persisted and canonical scene data use only the new tagged representation.
- There is no scalar/tuple compatibility parser, deprecated alias, or migration
  path. The application is pre-production.
- Yjs reads are nevertheless fail-closed: a dedicated decoder accepts only
  finite, nonnegative `uniform` and complete `per-corner` values. Scalar,
  tuple, non-finite, negative, incomplete, and unknown values raise the same
  typed `SceneSchemaError` used by other canonical component decoders.
- External host-shaped APIs may keep their natural scalar/per-corner surface.
  Figma, Penpot, web-import, plugin, and AI adapters convert exactly once at the
  engine boundary.
- Renderer wire buffers may keep fixed numeric tuples. Conversion occurs at
  serialization/chrome boundaries; tuples do not leak back into scene state.
- `glaze-ai` consumes `uniformValue()` and `perCornerValue()` from
  `@repo/shared`; it does not duplicate constructors.
- Root and AI source changes land in lockstep because the root web workspace
  compiles private AI source. Each semantic phase updates and commits AI first,
  then verifies and commits root while explicitly excluding the changed gitlink.
- The parent repository does not commit a new `.private/glaze-ai` gitlink. AI
  changes are committed to its existing PR branch and the user updates the
  main-to-main submodule pointer separately.

## Alternatives rejected

1. Keep `number | tuple` for corner radius and only share an implementation
   behind property-specific wrappers. This preserves two authoring models and
   does not deliver the requested common API.
2. Introduce one highly generic `DistributedValue<T, Distribution>` union.
   This makes invalid distributions easier to construct and forces consumers to
   understand variants their property never supports.
3. Retain `uniformStrokeWeight()` as a compatibility alias. That leaves two
   names for the same operation and contradicts the no-migration, day-zero
   model.

## Verification

- Shared unit tests prove construction, defensive copying for aggregate values,
  and stable named-corner order.
- Paint tests prove stroke behavior is unchanged under the shared constructors.
- Engine tests prove uniform/per-corner normalization, component defaults,
  cloning, serialization, variables, and SVG behavior.
- Web, renderer, universal-plugin, E2E fixture, and AI focused suites prove each
  boundary converts rather than leaking old scalar/tuple scene values.
- Static searches reject `uniformStrokeWeight`, `perSideStrokeWeight`, scalar
  scene corner-radius literals, and tuple scene corner-radius literals.

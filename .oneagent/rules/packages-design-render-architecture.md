---
name: "@repo/design-render architecture"
description: "Architecture and API docs for @repo/design-render"
globs: "packages/design-render/**"
applyTo: "packages/design-render/**"
paths:
  - "packages/design-render/**"
---

# @repo/design-render

The pure, host-neutral half of rendering and measuring a `.crystal` design outside the
editor's canvas: materializing a page as a scene, the geometry environment text is laid out
in, and the projection that resolves the geometry the editor would show. The server's design
rasterizer and lint geometry run it, and so can the editor answering the same questions for a
caller that cannot import the renderer itself.

**Dependencies:** `@repo/crystal-format`, `@repo/engine`, `@repo/renderer`, `@repo/workspace`,
`@repo/shared`. No network, no file system, no render-core host.

## Modules

```
src/
├── rasterScene.ts          — buildRasterScene: one page as an ephemeral WorkspaceDoc scene
│                             (+ sceneImageKeys, sceneImageExtents, rootPaintsNothing,
│                             subtreeIds)
├── geometryEnvironment.ts  — createRendererGeometryEnvironment(faces): font-table shaping,
│                             no fallback substitution, code-point graphemes, code-unit order
├── measureSceneGeometry.ts — measureSceneGeometry: projection + per-text measurement over a scene
└── types.ts                — CrystalLocalBox, CrystalTextExtent, CrystalResolvedGeometry, STORED_GEOMETRY
```

Each module is its own subpath export (`@repo/design-render/rasterScene`, `/geometryEnvironment`,
`/measureSceneGeometry`, `/types`) and there is no barrel. That is load-bearing: `/types` imports
only engine types, so code bundled where `@repo/renderer` must not reach (the on-device agent's
helper) can still use the geometry vocabulary and `STORED_GEOMETRY`.

## `buildRasterScene`

Materializes the WHOLE page holding the requested roots in an ephemeral, unpersisted
`WorkspaceDoc` (a root's pixels depend on its ancestors and on the component sets its
instances render; sets on other pages are carried along as extra roots). `maxNodes` bounds
the scene; over it, the outcome is `too-large`. The caller owns `scene.dispose()`.

## `measureSceneGeometry`

```ts
measureSceneGeometry({
  graph,              // any SceneGraphLike; only read
  nodeIds,            // nodes to project and measure, all present in graph
  environment,        // createRendererGeometryEnvironment(faces)
  textLayoutMetrics,  // render-core's canonical text metrics
  maxPasses,
  maxTextBytesPerPass,
}) // → { boxes, textExtents, patches, diagnostics }
```

Runs the renderer's scene-geometry projection over `graph`, then measures every text node at
its resolved box. Nothing is written: `patches` are the boxes the projection moved and `boxes`
already folds them over the stored ones, so a caller that needs the scene itself updated
commits `patches` on its own terms. A projection that throws keeps the stored boxes and
reports `projection-failed:<name>`; a text measurement that throws reports
`text-measurement-failed`. Wrapped text (`fixed` / `auto-height`) never reports an extent
wider than its box.

## Testing

```bash
pnpm --filter @repo/design-render test
pnpm --filter @repo/design-render check-types
pnpm --filter @repo/design-render lint
```

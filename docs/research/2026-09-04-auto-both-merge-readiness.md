# Auto-both merge readiness research

Date: 2026-09-04; implementation status updated 2026-09-08

Status: public-repo implementation complete in this worktree; browser validation
intentionally not run, and private-server migration explicitly excluded
Scope: `codex/fix-text-auto-width` after merge commit `e8324699b` (`origin/main` at `2485fb501`)

## Implementation outcome

All merge gates identified by this research are implemented in the worktree:

- one source-marked logical text fallback family flows through live, preview,
  web, native and detached rendering; style selection is exact, then 400
  upright, while unicode subsets remain distinct physical faces;
- unbounded `auto-both`/`auto-width` letter-spacing edge correction lives in
  the canonical Rust layout cache and is shared by metrics, paint, readback and
  export; wrapped fixed/auto-height behavior remains explicitly characterized;
- raster node framing is finalized from export-owned text layouts before its
  surface is allocated;
- candidate geometry is prepared only after its session has registered fonts
  and images, using that session's own metrics authority;
- caret, selection, navigation and SVG positioning fail closed on missing or
  stale canonical snapshots; materialized SVG occurrences use payload-in /
  snapshot-out against the same render-core font store;
- synchronous admission is capped at 4096 encoded bytes per request and per
  Scene Geometry pass, plus 256 source nodes and 64 levels of source depth;
  text-mark strings and nested attribute work count against the same admission
  budget before font interning or transport;
- the transitional font-table provider is removed, central `Math.ceil`
  quantization is retained, and public architecture documentation is updated.

The snapshot wire is revision-gated and carries both authored text (for PM
identity/navigation) and painted text (for `textCase`-correct SVG). Emoji font
support remains out of scope: no emoji asset, loader, selection role or
acceptance claim was added.

Desktop QA confirmed that Arabic is shaped as connected Noto Sans Arabic
glyphs and that a text node's `components.fills` color reaches the canvas. The
persisted QA node retained its old 211 px stored height, so it was not used as
fresh geometry evidence. The canonical Rust regression creates a fresh
`auto-both` payload and pins the Figma reference at 187×121, the authored Inter
baseline, natural fallback-ink overflow, mixed `Aسلام`, and unchanged pure
Inter metrics.

Verification completed with all affected package typechecks and lints,
focused/changed TypeScript suites, the render-core unit and integration suites,
Rust snapshot/ABI tests, native detached-renderer tests, import-boundary checks
and a clean `git diff --check`. One unchanged wall-clock performance test failed
under concurrent load and passed immediately in isolation. Three native tests
that require the process-wide main Metal host remain environment-blocked while
other Crystal checkouts are running; the other 84 native library tests pass.
The web/browser app was intentionally not started.

The checked-out private server still consumes the deleted transitional
font-table metrics provider. It was researched but not migrated, per the
explicit decision that the non-production server is outside this PR. Therefore
the public code is ready for review on its own, but a merge workflow that
requires the private submodule to typecheck must either exclude that submodule
or schedule its separate migration before advancing the gitlink.

## Question

What remains before the font-correct text auto-box work can be merged, and how should the seven open areas be completed without creating fallback cascades, duplicate typography authorities, or a helper per special case?

In this note, **Auto box** means the existing stored value `auto-both`. The enum and UI are not to be renamed; this is the terminology contract in `docs/superpowers/specs/2026-09-01-text-auto-box-metrics.md:9-22`.

## Decision summary

At research time the branch was not ready to merge. Two issues could directly
produce incorrect pixels, three left production paths on the wrong authority,
and two were cleanup/safety gates. The table below records that initial audit;
the implementation outcome above is the current state.

| Area                           | Classification              | Current outcome                                                                  | Recommended merge gate                                                                       |
| ------------------------------ | --------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Font fallback metadata         | **Hard blocker (P1)**       | Production never marks the real text fallback                                    | Carry one fallback marker end-to-end and select one style-matched logical fallback           |
| Letter spacing                 | **Hard blocker (P1)**       | Box width is corrected, painted glyph positions are not                          | Correct paragraph/line origin in the canonical Rust layout cache; remove metrics-only repair |
| Raster export framing          | **Hard blocker (P1)**       | Export-owned text paints, but frame-owned cache decides the PNG/JPEG surface     | Finalize raster node framing after export `Prepare`, from the export-owned layouts           |
| Candidate/preview provider     | **Hard blocker (P1)**       | Geometry runs before candidate fonts/session exist                               | Make measurement session-scoped, explicit, and post-resource-registration                    |
| Caret/navigation               | **Hard blocker (P2)**       | Cache misses and key navigation use `layoutTextDoc`                              | One revision-aware canonical editing geometry source; no TS measurement fallback             |
| Synchronous work bounds        | **Hard blocker (P1)**       | Sync measurement has no admission bound                                          | Enforce measured/documented limits and typed failure                                         |
| `Math.ceil`                    | **Keep; align contract**    | Deliberate lower-bound and convergence policy conflicts with older spec wording  | Retain the single central ceil and update spec/plan rationale/tests                          |
| Interim provider, docs/imports | **Cleanup blocker (P2/P3)** | Duplicate provider remains; public seams are undocumented; imports violate rules | Delete/narrow/document/regenerate/fix imports before merge                                   |

The cross-cutting model should be:

1. One authored font tuple on a text span.
2. At most one **logical text-fallback family** selected for that span's weight/slant.
3. Unicode subset files belonging to that selected family are physical faces, not additional fallback choices.
4. Typography is computed once by render-core and exposed through two coherent views of the same revision: synchronous metrics for geometry and a positions snapshot/query source for editing surfaces.
5. A missing/stale canonical answer means “do not commit/draw derived geometry yet”, not “run a second estimator”.

This preserves the specification's one-deep-module requirement (`docs/superpowers/specs/2026-09-01-text-auto-box-metrics.md:131-166`) and its prohibition on permanent dual algorithms (`:190-205`).

## Branch and merge baseline

- `HEAD` is `e8324699b`, a merge of `origin/main`; `git merge-base HEAD origin/main` is `2485fb501`. The main-code merge is therefore present, not only submodule movement.
- The only pre-existing working-tree change observed during this research is `.private/crystal-server`. It was inspected read-only to trace the renderer API dependency, but it was not edited, staged, or reset.
- Against `origin/main`, the feature has 109 changed files and roughly 9.6k insertions. Review and verification must therefore target the complete diff, not only files touched by merge conflicts.
- Commit `d0c62b7d0` describes itself as fixture regeneration after main's default-colour change. After merging current `origin/main`, those six fixture files no longer appear in `git diff origin/main...HEAD`; main now carries the same result. There is therefore no unrelated fixture delta to remove from this PR, even though the historical commit remains reachable.

## Shared fallback model

### Invariant

For one shaped span/run:

```text
authored logical family
  + zero or one selected fallback logical family
    + zero or more physical unicode-subset faces of that selected family
```

Emoji support is explicitly outside this PR. Do not introduce a role enum or another future-facing fallback kind. The source model only needs to say whether a registered family is the one text fallback:

```ts
interface FontRegistrationOptions {
  weight: number;
  italic: boolean;
  isFallback?: boolean;
}
```

This is one model, not separate helpers for web, native, preview and export. One existing font-registration encoder should map the marker to the wire flag. Rust should own one style-aware selector, for example `fallback_for(weight, italic)`, with the existing deterministic policy: exact tuple, otherwise regular 400 upright. All consumers use its result.

### Emoji boundary — explicit non-goal

The repository currently neither contains nor loads an emoji font. `packages/render-core/src/text/fonts.rs:58` deliberately excludes system fonts, and the retained differential spike records the absence of an emoji face. This PR must therefore not add an emoji asset, loader, role, fallback branch, coverage split, or acceptance claim. Existing dead `isEmoji`/`emoji_alias` plumbing should be removed or left untouched only where protocol compatibility requires it; it must not be expanded into a new public abstraction. A future emoji feature starts from a separate decision with a real font resource and tests.

## 1. Production font registration loses text-fallback metadata

### Current flow and evidence

Production follows `RenderCoreGraphBinding` → `createFontPushChannel` → `RenderCoreHost.registerFont` → web/native adapter → Rust `FontStore`.

- `packages/renderer/src/render-core/channels/fontPushChannel.ts:56-80` receives family, weight, italic, bytes and subset metadata, but calls `registerFont` with only weight/italic.
- `packages/renderer/src/render-core/RenderCoreHost.ts:115-124` exposes `isFallback?` and `isEmoji?`; no production registry metadata feeds them.
- `packages/renderer/src/render-core/channels/registerFont.ts:27-45` encodes those booleans for WASM.
- `apps/native/src/host/tauriRenderCoreHost.ts:626-635` independently encodes the same bits for native.
- `packages/render-core/src/text/fonts.rs:66-86` stores `fallback_aliases: Vec<String>` plus one `emoji_alias`; `:159-164` appends every fallback registration.
- `packages/render-core/src/render/text/style.rs:159-207` gives each span its primary family, same-family subset aliases, the entire global fallback vector, then emoji.
- `packages/client/product/src/features/editor/core/fonts/bootstrapBundledFonts.ts:6-35` registers four Inter style slots but does not declare their role.
- A separate old spike path does mark `entry.family === 'Inter'` at `packages/client/product/src/features/editor/spike/installRenderCoreFontPush.ts:60-81`. That path is not the production `RenderCoreCanvasEngine` path, so its green test is misleading.
- Legacy TS fallback already resolves one face: exact Inter weight/slant, then Inter Regular, then `null` (`packages/renderer/src/shapes/text/fonts/resolveFallbackFont.ts:11-44`). This is useful policy evidence, not an authority to retain.

Candidate resources repeat the omission:

- `packages/renderer/src/render-core/candidateRenderContracts.ts:16-25` has no fallback role.
- `packages/client/product/src/features/workspace-preview/generation/types.ts:61-67` has no fallback role.
- `packages/client/product/src/features/workspace-preview/generation/collectPreviewResources.ts:67-103` collects only authored/used font tuples.
- Web detached rendering registers candidate fonts without flags at `apps/web/src/host/detached-renderer/createDetachedRenderCoreHost.web.ts:468-485`; native detached rendering hard-codes `flags: 0` at `apps/native/src/host/detached-renderer/createDetachedRenderCoreHost.native.ts:575-590`.

### Risk

Arabic/other missing glyphs reach `.notdef` instead of the intended fallback. Naively marking all four Inter faces as fallback would append four aliases and make selection registration-order-dependent. Web, native measurement, native Metal, and detached preview can also resolve different fonts from the same scene.

### Recommended shared API and minimal change

1. Add `isFallback?: boolean` to the source font registration model (`RegisterFontOptions`/`RegisteredFont`) and candidate/preview resource contracts.
2. Mark Inter once in the bootstrap/resource source. `fontPushChannel` transports metadata; it must not infer magic family names.
3. Expose only this one fallback marker at TypeScript boundaries; do not add an emoji role.
4. Put flag encoding in one existing registration module and reuse it from WASM, native measurement, native Metal and detached hosts.
5. Replace Rust's global fallback `Vec` with one logical text fallback family containing its style/subset faces. Select one alias for the current style before building the paragraph style.
6. Delete or rewire the old spike installer/test so there is one owner of the rule.
7. When the selected fallback registration changes, invalidate all text layout caches and dirty all text-bearing tiles/nodes, not only nodes whose authored family tuple matches the arriving resource. One fallback can affect any authored family missing a glyph. The TypeScript metrics cache is already cleared globally at `packages/renderer/src/render-core/engine/RenderCoreGraphBinding.ts:59-68`; render-core's retained layouts/tiles must follow the same dependency rule.

### Required tests

- Production `fontPushChannel`: Inter carries `'text'`; authored fonts carry no role.
- Four Inter styles select exactly one matching alias; a missing style selects exactly 400/upright.
- Re-registration/page switch replaces state rather than growing a chain.
- Unicode subsets remain reachable as physical faces of the selected logical family.
- The same resource produces identical flags/selection in web, native measurement, native Metal and detached candidate rendering.
- Arabic/other covered-script corpus uses the registered fallback. No emoji acceptance test belongs to this PR.

## 2. Letter spacing fixes metrics but not paint

### Current flow and evidence

The required behavior is internal-boundary spacing with no trailing line-end spacing (`docs/superpowers/specs/2026-09-01-text-auto-box-metrics.md:207-220`). Current SkParagraph behavior contributes half spacing at both outer edges.

- `packages/render-core/src/render/text/style.rs:210-215` passes the full spacing value to Skia.
- `packages/render-core/src/render/text/metrics.rs:36-64` explicitly documents that paint retains Skia's edge distribution while metrics subtract it.
- `packages/render-core/src/render/text/metrics.rs:107-149` and `:190-205` compute a separate corrected logical width from first/last span spacing.
- `packages/render-core/src/render/text/paint.rs:57` paints from the uncorrected paragraph `x_origin`.
- `packages/render-core/src/render/text/layout.rs:513` keeps `CachedText.content_width` as raw `max_intrinsic_width`, so old extents and new metrics can disagree inside one cache.
- The spike recorded a +20 px single-cluster shift of +10 px and a -10 px shift of -5 px: exactly Skia's leading half-gap.

### Risk

An Auto box can have the desired width while its glyphs are shifted by `spacing / 2`. Positive spacing creates a fake left inset; negative spacing paints before the logical origin. Paint, caret snapshots, selection, decorations and PDF then agree with each other but disagree with the logical box.

### Recommended common implementation

Compute the two outer-edge adjustments once during canonical layout and store the corrected result:

```rust
struct InlineSpacingEdges {
    leading: f32,
    trailing: f32,
}
```

For unbounded `auto-both`/`auto-width` paragraphs:

1. shift `x_origin` left by `leading`;
2. set cached content width from the shifted origin and raw intrinsic width minus `trailing`;
3. make metrics return the cache's corrected width;
4. remove the separate `span_letter_spacing_px`, `end_letter_spacing`, and `paragraph_logical_width` repair path from `metrics.rs`.

One cache-level correction then reaches fill/stroke paint, ink bounds, decorations, caret/selection snapshots and exports. Do not add per-consumer spacing helpers.

Wrapped `fixed`/`auto-height` layouts with mixed styles can start/end each visual line on a different run. A paragraph-level correction does not fully solve that case. This PR should either add per-visual-line edge offsets in the same cache structure or explicitly scope the first change to the unbounded auto modes and lock wrapped behavior with characterization tests. It must not silently claim all-mode correctness.

### Required tests

- Exact `N-1` width for +20% and -10%, including one grapheme and precomposed/decomposed forms.
- Positive/negative spacing does not change a one-cluster glyph's natural left ink inset.
- `CachedText.content_width` equals canonical metrics width for auto modes.
- First caret, selection snapshot and PDF use the same corrected origin.
- Mixed spans use the first run's leading and last run's trailing half-gap while preserving the internal boundary.
- Multiple hard-newline paragraphs.
- Per-line wrapped characterization, especially mixed spacing at visual line edges.

## 3. Raster export framing happens before export-owned layout exists

### Current flow and evidence

- `packages/render-core/src/render/engine/export/encoded.rs:262-345` starts a node export. At `:307-322` it computes the device rectangle from the frame caches; the inline TODO explicitly says to frame after `Prepare` from the job's own layouts.
- `packages/render-core/src/render/engine/export/encoded.rs:376-435` allocates the surface and fixes base/device before the job begins.
- `packages/render-core/src/render/engine/export/job.rs:292-357` stores that surface/base and separately owns `subtree_text` and `override_text` as the only caches paint may use.
- `packages/render-core/src/render/engine/export/encoded.rs:926-1005` populates those export-owned text caches during `Prepare`, then advances directly to `Paint`.
- `packages/render-core/src/render/engine/export/mod.rs:128-195` correctly includes text ink when a layout is present, but deliberately degrades to the logical box when the provider is empty.
- Existing offscreen tests at `packages/render-core/src/render/engine/export/tests_metal.rs:298-355` and `:407-449` prove glyphs paint from export-owned layout while still expecting `600×80`, the authored logical box. They do not prove overhang-aware framing.

This blocker is specific to raster PNG/JPEG. PDF already lays out into owned maps and only then calls `export_bounds`: `packages/render-core/src/render/engine/export/pdf.rs:742-809` populates/attaches owned layouts, and `:931-1002` retrieves those maps and frames from `TextLayouts(&text_layouts, &override_text_layouts)`. Keep the working PDF order and use it as the precedent.

### Risk

Offscreen/culled text can paint correctly yet be clipped because surface allocation was based on an empty or stale frame cache. The mismatch is history- and viewport-dependent, violating the same-scene/same-result invariant.

### Recommended shared model and minimal change

Introduce one framing plan owned by the export job:

```rust
enum ExportFramingPlan {
    Fixed(/* region/slice geometry */),
    Node { id: u32, scale: f32, contents_only: bool },
}
```

- Region/slice exports keep their explicit crop and can allocate immediately.
- Node exports retain the scene/modifier/root inputs but defer final bounds, base matrix, device validation and surface allocation.
- At the end of `Prepare`, call one `finalize_framing` using `TextLayouts(&job.subtree_text, &job.override_text)`, then enter `Paint`.
- Treat a post-prepare over-cap or allocation failure as the same typed all-or-nothing export failure. Update comments/tests for the later failure timing.

This avoids a second text-layout path and avoids separate framing helpers for normal, italic and fallback text.

### Required tests

- Frame cache empty and deliberately stale/different while export-owned cache has Lobster/italic left/right overhang.
- Arabic bottom overflow from a registered fallback.
- Descendant text with `contentsOnly` true/false.
- Effective instance text overrides.
- Rotation, skew and mirrored transforms with outward device alignment.
- Exact device dimensions derived from ink bounds, not the authored box.
- Deferred allocation/over-cap failures preserve queue, pin and terminal-outcome behavior.

## 4. Candidate rasterizer, preview and export lack a candidate-owned provider

### Current flow and evidence

- `packages/renderer/src/render-core/candidateRenderGeometry.ts:49-68` openly uses an ambient provider or none. A candidate-only font is therefore measured with the editor canvas's fallback; headless mode keeps authored dimensions.
- `packages/renderer/src/render-core/createSceneRasterizer.ts:1071-1086` creates one projection before any session.
- The graph is projected at `:1181-1206`, the host session is created at `:1245-1304`, candidate resources are registered at `:1306-1381`, and the snapshot is applied only at `:1383-1413`.
- Web's detached core contract omits text metrics (`apps/web/src/host/detached-renderer/createDetachedRenderCoreHost.web.ts:37-52`).
- Main native rendering already proves a local measurement-core pattern (`apps/native/src/host/createNativeHost.ts:165-188` and `apps/native/src/host/render-core/textMeasurementCore.ts`), but the detached native host does not receive an equivalent provider.

### Risk

The same candidate can obtain different persisted Auto-box geometry depending on whether an editor canvas happens to be open and which fonts it loaded. Preview can also size against one font store and paint against another. That is a correctness bug, not acceptable graceful degradation.

### Recommended lifecycle/API

The rasterizer session that owns candidate resources must also own its metrics authority:

1. Decode the graph.
2. Create the detached render session.
3. Decode/register fonts and images, including the text-fallback marker.
4. Create/bind a `TextLayoutMetricsProvider` to that session's serializer/font-id namespace.
5. Project candidate geometry with an explicit `GeometryProjectionEnvironment` containing that provider.
6. Apply the now-settled snapshot and render/export.

Do not share the main canvas provider: its font store, serializer ids and lifetime differ, and concurrent candidates would be unsafe. Web can expose metrics from its per-session in-process core. Native should reuse the established surfaceless measurement-core design per detached session (or a clearly namespaced session factory) and register identical font bytes/roles into measurement and Metal cores.

Keep orchestration common: extend the host session contract with a candidate-scoped metrics capability or a `prepareGeometry(graph)` operation, rather than reimplementing projection order in web and native.

### Required tests

- An ambient provider with conflicting font bytes cannot affect a candidate.
- Candidate fonts are registered before the first measurement.
- Missing provider/resource fails candidate readiness explicitly; it does not retain authored Auto-box values.
- Web/native return equivalent metrics and pixels for the same serialized candidate/resources.
- Two concurrent sessions with different font bytes/id namespaces do not cross-contaminate.
- First preview/export frame has settled `auto-both` geometry.

## 5. Caret and navigation still use the TypeScript layout authority

### Current flow and evidence

- `packages/client/product/src/features/text-editor/keymap.ts:85-108` documents and performs unconditional `layoutTextDoc`; calls at `:151` and `:180` drive vertical arrows/Home/End from those lines.
- `packages/client/product/src/features/text-editor/selectionDecoration.ts:100-143` prefers a render-core snapshot, then rebuilds the layout in TypeScript.
- `packages/renderer/src/render-core/readback/activeTextLayoutSource.ts:18-24` explicitly licenses that surface fallback; `:32-37` returns only `LayoutResult | null`.
- `packages/renderer/src/render-core/readback/installTextLayoutSource.ts:14-34` repeats the first-frame TS fallback contract.
- `packages/renderer/src/shapes/text/types.ts:135-144` has no source revision in `LayoutResult`.
- The wire snapshot header is only version + line count (`packages/renderer/src/render-core/readback/ReadbackChannel.ts:111-169`); it cannot prove that its text/box revision matches the active edit.
- Rust already owns canonical caret, selection and point mapping queries at `packages/render-core/src/render/text/readback.rs:64-227`, but the TypeScript host surface exposes only the layout snapshot.
- A further non-raster export consumer remains on TS positions: `packages/client/product/src/features/editor/core/operations/textGeometryProvider.ts:15-26,38-96`. This affects SVG `<tspan>` origins and should be included in the migration scan even though the immediate reported gap is editing navigation.

### Risk

Kerning, ligatures, Arabic shaping, fallback, emoji and corrected letter spacing can place line/caret boundaries differently from `layoutTextDoc`. A cache miss therefore produces a visibly plausible but wrong caret/navigation result. Without a revision, even a non-null snapshot may be stale.

### Recommended shared interface and minimal change

Create one revision-aware editing geometry source used by selection, keymap, hit testing and SVG positions:

```ts
interface TextEditingGeometrySource {
  getLayout(
    nodeId: string,
    expectedRevision: number,
  ): { revision: number; layout: LayoutResult } | null;
}
```

- Add the canonical text/layout revision to the Rust snapshot wire and decoded result.
- Pass the same source from `EditorMount` to both the selection plugin and keymap; remove module-local resolution helpers.
- Remove `layoutTextDoc` fallback from production editing surfaces.
- On missing/stale data, fail closed: no fabricated overlay; navigation returns `false` so ProseMirror's DOM behavior may handle the key, or the command is deferred until a current snapshot exists. Pick one policy and test it. Do not compute alternate positions.
- Longer-term, expose Rust's direct caret/selection/point queries under the same interface. Vertical navigation still needs canonical line boundaries, so the snapshot or a canonical navigation query remains necessary.

### Required tests

- `AV`, `To`, `fi`, Arabic/text fallback and positive/negative spacing.
- A stale revision is rejected even when the node id matches.
- Cache miss produces no TS measurement and no wrong decoration/command.
- Selection and keymap receive the same snapshot/source.
- First-edit-frame transition, native cached readback and page/serializer switch.
- SVG positioned text no longer reconstructs glyph advances independently.

## 6. Quantization, synchronous work limits and interim provider

### 6a. Keep the deliberate `Math.ceil`; align the specification and plan

The older specification says canonical floats survive until the existing storage boundary quantizes (`docs/superpowers/specs/2026-09-01-text-auto-box-metrics.md:207-221`) and the original plan tests `129.25`, not `130` (`docs/superpowers/plans/2026-09-01-text-auto-box-metrics.md:351-362`). The branch later made an explicit reviewed policy change in commit `0c27367a8` (`fix(renderer): ... restore lower-bound quantization`). Its commit rationale and current code make `ceil` deliberate, not an accidental scattered fallback:

Current code adds a typography-specific ceil:

- `packages/renderer/src/systems/sceneGeometry/textIntrinsicSize.ts:136-165` defines `ceilContentExtent`.
- `:193-234` applies it to every content-owned axis.
- `packages/renderer/src/systems/sceneGeometry/defaultStages.ts:83-90` describes it as the only lower-bound quantization.
- The actual shared write boundary already rounds non-exact transforms at `packages/engine/src/nodes/roundTransform.ts:27-38`.

**Recommendation: keep it.** `ceilContentExtent` is one centralized resize-mode policy, not several typography calculators. It ensures a content-owned integer box is never smaller than its measured logical extent and makes the second projection converge before the generic `Math.round` boundary can turn `129.25` into `129`.

The merge task is documentation alignment: amend the spec/plan wording to say canonical floats are preserved through render-core measurement and then ceiled once when a content-owned axis becomes a persisted box. Retain tests for `129.25 → 130`, second-pass idempotence, no repeated delta, and the ±1 px reference tolerance. Reverting to storage-boundary rounding would require a separately approved lower-bound/convergence design.

### 6b. Synchronous measurement has no work admission bound

- `packages/renderer/src/systems/sceneGeometry/defaultStages.ts:92-145` synchronously measures every affected non-fixed text node.
- `packages/renderer/src/text-metrics/createTextLayoutMetricsRequest.ts:66-85` flattens, sizes and allocates the complete encoded document with no cap.
- `packages/render-core/src/render/text/metrics.rs:333-356` synchronously decodes and lays out the complete payload.
- `packages/render-core/src/scene/apply_delta_v2/text.rs:84-180` accepts wire-sized paragraph/span counts and allocates vectors; bounds checks protect memory safety, not latency.
- The renderer's `MAX_CACHED_NODES = 4096` at `packages/renderer/src/systems/sceneGeometry/textIntrinsicSize.ts:92-108` bounds retained cache entries, not measurement work.
- Normal render layout has explicit `MAX_TEXT_LAYOUTS_PER_FRAME`, progress and deadline bounds at `packages/render-core/src/render/engine/text_nodes.rs:33-55`; the synchronous metrics route bypasses them.
- Candidate input permits up to 1,000,000 text code units and 2,048 paragraphs (`packages/workspace/src/operations/candidate/candidateOperation.ts:43-49,982-1013`), enough to make “one affected node” pathological.
- The architecture rule requires injected budgets or explicit caps (`.oneagent/rules/packages-render-core-architecture.md:48-49`).

A same-frame synchronous API cannot be made resumable without changing its contract. The measured solution is one `4,096 B` encoded-document budget, applied both to an individual request and cumulatively to all text work in one Scene Geometry fixpoint pass. The 20-fixture corpus peaks near `316 B`. On the reference Apple Silicon host, wrapped release builds measured `590 B ≈ 0.24 ms`, `1,100 B ≈ 0.51 ms`, `2,125 B ≈ 1.73 ms`, and `4,095 B ≈ 6.47 ms`; `16,460 B` jumped to roughly `125 ms` and `32,845 B` to roughly `605 ms`. The chosen cap therefore stays within a 16 ms target on the measured host with about 13× corpus headroom.

1. Enforce `4,096 B` before Rust layout and use the same cumulative allowance in the TypeScript projection pass.
2. Preflight declared paragraph/span record counts against the remaining bytes before allocating their vectors.
3. Return one typed “measurement limit exceeded” failure. A deterministically admitted prefix may commit, while the first rejected node and the unprocessed tail retain their existing boxes and produce a diagnostic; no guessed size is synthesized.
4. Count cache-hit payloads against the pass budget because flatten/encode/compare still perform synchronous work.
5. If product correctness requires larger synchronous documents, architecture A no longer satisfies the gate; move this work to a resumable canonical layout result instead of hiding it behind a larger cap.

Tests need exact-boundary/over-boundary payloads, one huge span, many empty spans/paragraphs, many affected nodes, malformed declared lengths, web/native parity, and proof that rejection does not write geometry.

### 6c. Delete the transitional font-table metrics provider

`packages/renderer/src/geometry-projection/fontTableMeasure.ts:272-400` labels `createFontTableTextLayoutMetricsProvider` as interim and documents that it ignores constraints/wrapping, returns no ink and fabricates baseline/Auto height. It remains exported from `packages/renderer/src/geometry-projection/index.ts:15-24` and has its own decoder/tests. The superproject has no production caller, but the checked-out server submodule consumes it in `.private/crystal-server/apps/server/src/features/frontier-layout/adapters/outbound/renderer-candidate-geometry-projection.adapter.ts:4,120`.

The provider cannot be deleted independently without breaking that server consumer. First migrate the server adapter: either make its approximation explicitly server-owned on top of the lower-level font-table measurement primitive, or replace it with a canonical render-core-backed server adapter. Then delete the renderer provider, its duplicate wire decoder, barrel export and provider-specific test. Replace the two tests that import `decodeFlatTextDocument` with a captured request/fixture-provider assertion or canonical TEXT decoder fixture. Update `packages/renderer/src/geometry-projection/environment.ts:51-57`, whose compatibility comment still points to this interim path.

This ordering matters for the current PR: coordinate the server change/merge before removing the export, and only then update the superproject gitlink deliberately. Do not make an uncommitted edit inside the already-dirty submodule checkout.

Do not create a new public test helper merely to preserve the old provider API.

## 7. Public subpaths, documentation and import hygiene

### Current evidence

- `packages/renderer/package.json:7-32` adds public `./text-metrics` and `./render-core/readback/TextLayoutMetricsChannel` subpaths.
- `packages/renderer/README.md:29-52` omits `src/text-metrics/` from the layout.
- `packages/renderer/README.md:140-145` still says `shapes/text` owns deterministic layout and that editing overlays use the same geometry, which points readers at the obsolete authority.
- `packages/renderer/README.md:154-169` requires deliberate, documented subpaths.
- `.oneagent/rules/import-hygiene.md:10-21` requires value and type imports from one module to be merged.
- `apps/native/src/host/render-core/textMeasurementCore.ts:52-54` splits value/type imports from `TextLayoutMetricsChannel`.
- `packages/renderer/src/render-core/readback/flattenTextDoc.ts:2-11` does the same for `@repo/engine/nodes` and `encodeSections`.

### Recommended minimal cleanup

1. Decide which seams are truly cross-workspace:
   - keep `./text-metrics` if apps need the platform-neutral contract;
   - keep the transport subpath only while host adapters genuinely import it;
   - remove the interim font-table provider from `geometry-projection`.
2. Document `src/text-metrics/` as the sizing seam and `readback` as the canonical positions seam. State that both bind to one render-core/font authority and that production does not fall back to TS measurement.
3. Update `packages/renderer/README.md`, then regenerate `.oneagent/rules/packages-renderer-architecture.md` through the repository's OneAgent workflow; do not hand-edit only the generated rule.
4. Merge each duplicate import into one declaration.
5. Keep app imports pointed directly at the owning package; do not add an app-local re-export bridge.

The two `canvasTextMeasurement.ts` setup files are intentionally duplicated and explain why at `packages/renderer/__tests__/_setup/canvasTextMeasurement.ts:26-31` and `packages/client/product/__tests__/_setup/canvasTextMeasurement.ts:25-30`. Given the repository's workspace boundaries, publishing a side-effecting jsdom shim from production source would be worse than this small test-only duplication. Treat it as an explicit exception unless a genuine shared test-utils workspace is introduced for broader reasons. It is unrelated to fallback selection and should not block this PR.

## Recommended implementation order

1. **Lock decisions:** emoji is out of scope; lock missing/stale editing behavior, synchronous limit values/latency target, and storage rounding policy.
2. **Font model:** one text-fallback marker, one style-aware logical fallback, metadata parity in main and detached hosts.
3. **Canonical letter-spacing layout:** correct cache origins/widths once; run raster/caret/PDF characterization.
4. **Candidate authority:** reorder detached lifecycle so fonts precede explicit candidate-scoped measurement.
5. **Geometry safety:** retain the central `ceil`, align spec/plan wording, and add sync admission/diagnostics.
6. **Editing/SVG positions:** revision-aware canonical source; remove production `layoutTextDoc` fallback.
7. **Export framing:** finalize node bounds/surface after export-owned `Prepare`.
8. **Cleanup:** delete interim provider/spike ownership, narrow subpaths, update README/generated rule, fix imports.
9. **Full corpus and platform verification:** then review the complete `origin/main...HEAD` diff and PR history.

Steps 2 and 3 should land before final candidate/caret/export golden assertions, because those consumers need the settled font and coordinate semantics. Export framing can be implemented in parallel conceptually, but its final tests need the same fallback/spacing corpus.

## Decisions that must be explicit before implementation

1. **Meaning of “one fallback”:** one selected logical text-fallback family per shaped fragment; its unicode subset files are not additional fallbacks. Emoji is not part of this contract.
2. **Snapshot miss — decided:** fail closed/no fabricated custom overlay and let ProseMirror handle or defer navigation. A one-frame missing custom caret is preferable to a plausible but non-canonical position.
3. **Synchronous latency budget — decided:** `4,096 B` per request and cumulatively per Scene Geometry fixpoint pass, derived from the measured Apple Silicon release benchmark in section 6b against a 16 ms target.
4. **Quantization:** keep commit `0c27367a8`'s single central lower-bound ceil and update the older spec/plan language. Reverting to shared-boundary `Math.round` requires a separately approved convergence/lower-bound replacement.
5. **Wrapped spacing — decided:** this PR corrects the unbounded `auto-both`/`auto-width` path only and retains a named wrapped-layout characterization. SkParagraph exposes one paragraph-wide paint origin and no mutable per-line offset; completing `fixed`/`auto-height` would require a separate retained glyph-run painting design. The metrics-only correction is removed rather than presented as an all-mode fix.

## Merge-ready verification checklist

Functional gates:

- Production and detached paths register the same text-fallback marker and select at most one logical fallback per shaped fragment.
- For unbounded `auto-both`/`auto-width`, paint, logical metrics, ink, caret, selection and export share corrected letter-spacing origins; wrapped behavior remains explicitly characterized, not claimed fixed.
- Candidate geometry uses only candidate-owned fonts/provider and is settled on its first frame.
- Caret/navigation/SVG positions never invoke `layoutTextDoc` as a production fallback.
- Export surface bounds come from export-owned layouts.
- Canonical floats are ceiled once at the documented content-size-to-persisted-box policy, and repeated projection is idempotent.
- Synchronous measurement rejects bounded work deterministically without writing guessed geometry.
- Interim provider and misleading spike-specific production wiring are gone.
- Public seams are documented and generated architecture rules match the README.

Minimum commands from the accepted specification (`docs/superpowers/specs/2026-09-01-text-auto-box-metrics.md:269-284`):

```bash
pnpm --filter=@repo/renderer test
pnpm --filter=@repo/renderer check-types
pnpm --filter=@repo/renderer lint
pnpm --filter=@repo/engine test
pnpm --filter=@repo/engine check-types
pnpm --filter=@repo/render-core test
pnpm --filter=@repo/render-core check-types
pnpm --filter=@repo/render-core lint
```

Also required:

- focused web/native same-payload font/metrics parity;
- candidate preview first-frame tests;
- offscreen export overhang golden/tests on Metal and the web backend where available;
- sequential text edit → font swap → spacing → fallback arrival → undo/redo, repeated on fresh and reused nodes;
- the complete Figma corpus in `docs/superpowers/research/assets/figma-text-bounds/figma-ui-measurements.json`, with UI-rounded logical dimensions within ±1 px or a documented font-binary/version difference.

## Primary repository sources

- `docs/superpowers/specs/2026-09-01-text-auto-box-metrics.md`
- `docs/superpowers/plans/2026-09-01-text-auto-box-metrics.md`
- `docs/superpowers/research/2026-09-01-figma-text-bounds-deep-research.md`
- `.oneagent/rules/packages-render-core-architecture.md`
- `.oneagent/rules/packages-renderer-architecture.md`
- `.oneagent/rules/import-hygiene.md`
- Production code and tests cited inline above.

No external secondary source was needed: the accepted spec, implementation, tests and repository rules are sufficient to establish all seven findings.

# P3B canonical render — corrective architecture and execution amendment

**Date:** 2026-08-01  
**Status:** draft for independent review  
**Supersedes:** Tasks 1–9 and the completion checklist in
`2026-07-30-f0-p3b-canonical-render.md`  
**Keeps:** the approved ownership and product requirements in
`2026-07-30-p3-canonical-materialization-design.md`

## Why this amendment exists

The original P3B plan was audited against the current integration tree, the reference branch, the
renderer/runtime APIs, both host implementations, and the E2E harness before implementation. It is
not executable as written and could appear green without satisfying canonical-render readiness or
product-parity rendering.

The load-bearing defects are:

1. the reference rasterizer targets an older export API and hashes raw bytes through an incompatible
   async helper;
2. its resource walker consumes a snapshot, not a graph, and has no node-type dispatch to patch;
3. the proposed readiness interface has no implementable production semantics for layout, resource
   decode acknowledgement, or render completion;
4. the web loader currently lives inside product code and the native shell exposes only the visible
   editor's global Metal `RenderHost`;
5. render-set orchestration was assigned to `@repo/renderer`, contradicting the approved design's
   `@repo/product` ownership, and its sample calls a non-existent rasterizer signature;
6. the existing E2E visual matcher screenshots a DOM element instead of comparing the PNG returned
   by the detached renderer;
7. the evaluator plan proves a runtime `null`, not compile-time exclusion from production bundles;
8. EXT-2 implementation exists, but its required resolved-transform cross-language fixtures are not
   present in the current tree and therefore still need an exit-proof audit.

No P3B production code may land from the superseded tasks. Every implementation task below receives
its own SDD brief, independent plan review, TDD implementation, exact-diff review, and scoped fix
loop before the next task starts.

## Binding decisions

### P3B-A1 — keep the approved P3A/P3B seam exact

P3B consumes:

```ts
interface CanonicalMaterializationForRenderV1 {
  readonly snapshot: NativeSceneSnapshotV1;
  readonly resources: NativeSceneResourceBundleV1;
  readonly snapshotHash: string;
}
```

It verifies `snapshotHash` with the shared semantic snapshot hasher before any host work and produces
owned PNG bytes plus prefixed raw-byte SHA-256 digests. It never mutates the input scene.

P3B does **not** create a new public materialization or artifact-upload API. The approved P3 design
ends this seam at `PNG bytes + digests`; P4 binds the contextual placement and the later F0
integration persists `canonical-render` / `contextual-render` refs through the already-proven P3A
artifact store. P3B nevertheless defines output DTOs that carry every fact needed for that later
content-addressed put. P3B is not evidence that the whole F0 render-ref pipeline is integrated.

### P3B-A2 — explicit root selection without changing snapshot identity

`SceneRasterizerRequest` gains an ordered, non-empty `rootIds` selection. Every selected id must be
unique and belong to `snapshot.rootIds`; arbitrary descendants and foreign ids are rejected during
preflight. Omitting `rootIds` selects the snapshot's complete root list for backwards compatibility.

The selection is render input, not scene identity. The original snapshot and `snapshotHash` remain
unchanged. Resource discovery receives the selected roots explicitly and walks only their reachable
closure. The returned artifact records the exact ordered selection.

### P3B-A3 — one raw-byte digest contract

`@repo/shared` remains the only SHA-256 implementation. P3B uses one reviewed helper for the
prefixed form of a raw-byte digest (`sha256:<64 lowercase hex>`); it never hashes a byte payload via
UTF-8 string conversion and never ports the renderer-local `sha256.ts`.

The semantic native snapshot hash and PNG byte digest are distinct contracts and are never compared
for equality.

### P3B-A4 — geometry settles before the host, render settles in the host

Readiness is split at the real ownership boundary:

- `@repo/renderer` deterministically projects derived geometry on the isolated graph with the
  existing `SceneGeometryProjection`; non-convergence is a typed `layout-unsettled` failure;
- the host validates/decodes required resources and returns per-resource typed acknowledgements;
- the host must expose one required `settleRender` fact that reaches render-core `Full` within a
  global bounded attempt/deadline budget; there is no optional/default-ready production method;
- the rasterizer owns policy: missing or unsupported required fonts are fatal, undecodable
  authorized images are typed degradations, and no root export or PNG encoding occurs after a
  readiness failure.

The rasterizer's existing stage race remains the cancellation/deadline authority, so a hanging host
promise cannot outlive the request outcome. Readiness never waits on a sleep, DOM paint, snapshot
length, or an arbitrary delay.

### P3B-A5 — decoded resource acknowledgement is explicit

`registerResources` cannot stay a fire-and-forget void call. The production adapters must return
immutable per-resource results after validation:

- fonts are validated without adding them to the visible editor's global font registry, then
  registered in the isolated core;
- images are decoded to bounded RGBA off the render thread when supported and registered through
  `registerAssetRgba` on both web and Tauri; decode failure becomes the declared degradation;
- byte length, pixel count, entry count, digest, abort, and deadline limits apply before a host
  allocation or registration;
- registration/validation diagnostics are deterministic and operation-order independent.

An encoded-image fallback that might silently draw a placeholder is not readiness evidence.

### P3B-A6 — detached means isolated from the editor surface

`ClientHost` owns a required `detachedRenderer` capability. Every product fixture and test double is
updated in the capability-contract task; no runtime host detection is permitted.

The web adapter creates a disconnected canvas and a fresh WASM/WebGL render-core instance. It reuses
one concrete loader implementation rather than copying it. Loader ownership is corrected by moving
the concrete web binding behind the web host capability; product code consumes the capability.

The Tauri adapter may not use the visible editor's `AppState.host`. The native shell gains a bounded
session-scoped offscreen protocol backed by independent `RenderHost` instances using
`OffscreenTarget`:

- create/destroy session;
- session-scoped delta/resource/viewport/background operations;
- bounded wait-until-Full and node export;
- unguessable or monotonic opaque session ids, exact lookup, maximum concurrent sessions;
- idempotent teardown, teardown-on-window-exit, cleanup on partial create failure, and isolation
  from the visible host;
- TS/Rust protocol fixtures and Metal integration coverage.

### P3B-A7 — renderer build identity is runtime evidence

Both adapters expose a non-empty real build identity tied to the renderer artifact or reviewed
source/build manifest, not a caller-supplied test string. Web and native identities use the same
documented format and are recorded in every raster artifact. Test dependency injection may override
identity only in focused adapter tests.

### P3B-A8 — render-set orchestration belongs to product

`@repo/renderer` renders one ordered root selection from one materialized snapshot. It does not know
candidate portfolios, responsive variants, placement, contact sheets, or judging policy.

`@repo/product` owns `produceCandidateRenderSet` over explicit immutable inputs:

- a canonical materialization plus candidate root selection;
- zero or more responsive variant materializations, each with its own verified snapshot hash and
  viewport (resizing one unchanged tree is not a responsive variant);
- optional contextual materialization with verified post-placement snapshot hash, candidate roots,
  neighbour roots, and viewport;
- an overall deadline/output-byte/artifact-count budget shared across the entire set.

The result is all-or-nothing and typed. It contains individual root renders, one flow contact sheet,
variant renders, optional contextual render, deterministic ordering, diagnostics/degradations, and
the source snapshot hash for every artifact. Diagnostic crops remain an explicitly optional future
extension and are not claimed by P3B.

### P3B-A9 — E2E compares the returned PNG

The E2E harness gains one exact-PNG visual path. It receives bytes from an E2E-only product bridge,
validates PNG structure/dimensions, then compares those bytes with the renderer-keyed baseline using
the existing comparison/tolerance code. It never screenshots a DOM element to prove detached output.

The bridge is compile-time E2E/development-only, carries no mutation capability, and works through
the same `ClientHost.detachedRenderer` surface on web and macOS. Baseline metadata records renderer
and build identity. Baselines are generated with the existing update flag, inspected, committed,
then verified in fresh clean runs without the flag on both targets.

The P3B visual corpus covers per-run text styling, radial gradient, image paint, inner shadow,
background blur, and corner smoothing. EXT-2 remains separately auditable: wrapping and per-child
cross-axis `alignSelf` require engine algorithm tests, pipeline integration, and committed
TypeScript-to-Rust fixtures made from resolved transforms. Missing any one keeps the F0 exit open.

### P3B-A10 — evaluator exclusion is structural

The evaluator consumes a local blinded presentational DTO, not a future F1 domain type. It accepts
no mutation callback, store, accept/commit use case, provider/model/path identity, or ordering cue.

Its route and dynamic import exist only behind a statically replaceable `import.meta.env.DEV`
branch. A unique marker is added to the existing web/native production-bundle scan, and both builds
must prove that marker absent. DOM tests cover unqualified labelling, blinding, accessibility,
empty/loading/error/broken-artifact states, and the absence of every mutation affordance.

## Corrected task sequence

### Task 1 — freeze contracts and baselines

Create the versioned P3B input/output, root-selection, readiness, resource-acknowledgement, host, and
product render-set types with compile-time/public-surface tests. Record baseline test/type/lint totals
for every package that later tasks touch. No host or render implementation lands here.

### Task 2 — candidate limits and abort boundary

Port and adapt the two leaf modules. Reuse `@repo/engine/export` limit predicates only where their
semantics exactly match; keep candidate aggregate limits local. Cover exact min/max boundaries,
zero/negative/fractional/NaN/infinite inputs, scaled overflow, aggregate resource budget, genuine
cross-realm signals, proxies, listener attach/remove, and already-aborted signals.

### Task 3 — frozen resource source and selected-root closure

Port the resource source/walker against current codecs. Replace the false node-type switch
regression with snapshot-schema drift tests. Prove deterministic closure for selected roots,
image/text/variable references, disconnected definitions/instances, missing resources, duplicates,
and current polygon/star/radial-shape snapshots.

### Task 4 — rasterizer extraction against current APIs

Port the rasterizer and both invariant suites with no private canonicalizer or hash. Adapt to the
current typed `ExportChannel`, the root-selection contract, shared raw-byte digest, strict host result
snapshotting, current package exports, and current node/component schemas. Every removed reference
assertion must be itemized and replaced by equal or stronger coverage. No readiness defaults.

### Task 5 — deterministic geometry and readiness policy

Add isolated geometry projection, resource-readiness reduction, render-settle policy, typed failure
and degradation unions, and the required host methods. Prove non-convergence, missing/unsupported
fonts, missing/undecodable images, deterministic diagnostic order, global budget exhaustion,
hanging/aborted host stages, and the load-bearing `no export / no encode before readiness` invariant.

### Task 6 — `ClientHost` capability and concrete loader ownership

Add `detachedRenderer` and update every real host, fixture, composition test, and fake. Move/reuse the
concrete web loader behind the web composition root so both visible and detached web rendering share
one loader. Add build-identity plumbing and mechanically prove no renderer host detection in product.

### Task 7 — web detached WASM/WebGL adapter

Adapt the reference host to current APIs on a disconnected canvas. Add real resource validation/RGBA
decode, geometry-prepared delta push, bounded Full drain, typed export/composition, abort/timeout,
late-load disposal, WebGL context cleanup, concurrent-session isolation, and no-visible-canvas
mutation tests. Run a browser-level real-WASM integration proof in addition to jsdom fakes.

### Task 8 — native offscreen Metal session protocol

Implement the bounded session map and session-scoped Rust/Tauri commands, an `OffscreenTarget`
builder, wait-until-Full evidence, export, build identity, lifecycle, and the TypeScript adapter.
Verify wire payloads in TS and Rust, concurrent isolation, session caps, unknown-session refusal,
cleanup after failures/exit, visible-host non-interference, and real Metal output where available.

### Task 9 — product-owned canonical/contextual render sets

Implement all-or-nothing orchestration over verified P3A-shaped inputs. Render roots, contact sheet,
true materialized variants, and fixture-supplied contextual placement with deterministic order and a
single aggregate budget. Prove semantic snapshot-hash checks, duplicate/foreign root refusal,
mid-set abort/failure cleanup, and no partial successful result.

### Task 10 — exact-PNG E2E, capability corpus, and EXT-2 audit closure

Add the E2E-only bridge, exact-PNG matcher, combined render fixture(s), build-identity baseline
metadata, and both target specs. Use the real build and renderer suite commands. Audit EXT-2's engine,
pipeline, and resolved-transform cross-language artifacts; add only the missing proofs and do not add
auto-layout fields to the render-core wire.

### Task 11 — compile-time dev-only blinded evaluator

Add the DTO, panel, DEV-only route/import, bundle marker, production scans, and DOM coverage. Keep it
presentational and incapable of acceptance or commit.

### Task 12 — full P3B verification and whole-plan audit

Run every touched TypeScript package's tests/typecheck/lint, shared verification, renderer browser
tests, web/native production bundle scans, native Rust tests/clippy, render-core Rust tests, E2E
unit/typecheck, fresh web/macOS builds, and clean renderer E2E runs against inspected baselines.
Mechanically verify one shared hash/canonicalizer, no readiness sleeps, no product host detection,
no visible-host use by detached native sessions, no evaluator marker in production, and exact
gitlink/worktree cleanliness where applicable.

Generate exact diff artifacts for every task and for the complete P3B range. P3B is complete only
after an independent whole-range reviewer returns PASS/CLEAN and re-adjudicates every deferred item.

## Per-task workflow and commits

Each task uses:

1. a repository-specific brief with exact files, current signatures, RED tests, commands, and commit
   title;
2. independent brief review;
3. strict TDD implementation by one implementation agent;
4. focused verification and a scoped commit;
5. exact committed-range diff artifact;
6. independent code review and a maximum five-round fix loop;
7. ledger entry before the next task.

No task uses broad `git add -A`. Generated baselines and Rust/TS wire fixtures are inspected and
staged by explicit path. A task that changes a wire constant or payload lands the TypeScript writer,
Rust reader, and shared fixture in the same commit.

## Completion criteria

P3B may be marked complete only when all are true:

- the rasterizer cluster is mainline, uses current codecs/export APIs, and has no local SHA or
  canonicalizer;
- ordered root selection is strict and does not alter semantic snapshot identity;
- isolated geometry, resource acknowledgement, and Full render evidence gate every capture;
- missing/unsupported fonts fail typed, undecodable images degrade typed, and readiness failure can
  never reach export or encoding;
- detached web and native sessions are genuinely isolated from the visible editor and expose real
  renderer build identity;
- native detached rendering uses independent bounded offscreen session handles with complete
  lifecycle and protocol tests;
- product-owned render sets produce roots, contact sheet, true variants, and contextual output under
  one all-or-nothing budget, bound to verified source snapshot hashes;
- E2E compares the returned PNG bytes on web-chromium-WASM and macOS-Metal against inspected,
  build-identified baselines;
- the locked capability corpus and EXT-2 resolved-transform cross-language proofs are committed and
  green;
- the blinded evaluator is structurally absent from web and native production bundles and cannot
  authorize mutation;
- full verification and independent whole-P3B review are clean;
- remaining integration work (persisting render refs and using real P4 placement inputs) is named as
  a later F0 dependency, never claimed as completed by fixture-only P3B evidence.

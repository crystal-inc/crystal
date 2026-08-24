# Ticket-driven progress

- Handle: `linear|parent=CRY-200|manifest=7b545cb2-26f2-4ed0-8007-2b7902a35ec7|sha256=11c1189b87f00132f92b940fb12e238dfefc6e125d95241b670d5f2390b13487`
- Manifest canonical JSON: `{"schemaVersion":1,"parent":"CRY-200","tickets":["CRY-201","CRY-202","CRY-203","CRY-204","CRY-205"]}`
- Manifest SHA-256: `11c1189b87f00132f92b940fb12e238dfefc6e125d95241b670d5f2390b13487`
- Control mode: Autonomously to completion — less control
- Tracker: Linear / crystal-design
- Parent spec: CRY-200
- Workspace: /Users/kamilmoskala/Desktop/projects/other/crystal/.worktrees/worktree-20260821
- Branch: codex/cry-194-multi-provider-runtime
- Fork point for this ticket set: 7a630b6fe51b6dee5221764990e237ad2c81eb81
- Root BASE: 7a630b6fe51b6dee5221764990e237ad2c81eb81
- Active status: `In Progress` (`started`)
- Completed status: `Done` (`completed`)
- Initial workspace state:

```text
7a630b6fe51b6dee5221764990e237ad2c81eb81
codex/cry-194-multi-provider-runtime
 M .private/crystal-server
 M apps/native/src/host/tauriRenderCoreHost.ts
 M packages/client/product/__tests__/features/live-draft/applyDraftCandidate.test.ts
 M packages/client/product/src/features/live-draft/applyDraftCandidate.ts
 M packages/client/product/src/features/live-draft/localSceneDraftProjection.ts
 M packages/engine/__tests__/serialization/nativeSceneResources.test.ts
 M packages/engine/src/serialization/nativeSceneResources.ts
 M packages/renderer/__tests__/render-core/delta/DeltaSerializerV2.overlay.test.ts
 M packages/renderer/src/render-core/delta/serializeOverlayDelta.ts
 M packages/renderer/src/render-core/engine/RenderCoreGraphBinding.ts
 M packages/shared/__tests__/canonicalJson.test.ts
 M packages/shared/src/canonicalJson.ts
 M packages/workspace/__tests__/doc/ephemeralWorkspace.test.ts
 M packages/workspace/src/doc/WorkspaceDoc.ts
 M packages/workspace/src/doc/workspaceRoots.ts
?? apps/native/binary-resource-benchmark.prototype.html
?? apps/native/src-tauri/tauri.binary-spike-5197.conf.json
?? apps/native/src-tauri/tauri.worktree-5187.conf.json
?? apps/native/src/spikes/
?? artifacts/
?? docs/research/binary-browser-storage-tooling.md
?? docs/research/binary-requirements-and-minimal-interface.md
?? docs/research/binary-tooling-measured-decision.md
?? docs/research/binary-transport-codecs-tooling.md
?? docs/research/draft-binary-resource-architecture.md
?? docs/research/draft-integrity-synthesis.md
?? docs/research/draft-revision-integrity.md
?? docs/research/spikes/
97717d3e72a7b39500424b2d653864ed401ca623
 M apps/server/__tests__/features/ai/adapters/outbound/codex-cli-agent.adapter.test.ts
 M apps/server/__tests__/features/ai/adapters/outbound/codex-cli-agent.live.test.ts
 M apps/server/__tests__/features/frontier-authoring/_compilerFixtures.ts
 M apps/server/__tests__/features/frontier-authoring/a0-realization-prompt.test.ts
 M apps/server/__tests__/features/frontier-authoring/compiler.test.ts
 M apps/server/__tests__/features/frontier-authoring/design-language.test.ts
 M apps/server/__tests__/features/frontier-authoring/design-program.test.ts
 M apps/server/__tests__/features/frontier-layout/application/solveCandidateLayout.test.ts
 M apps/server/__tests__/features/frontier-source-repair/_repairFixtures.ts
 M apps/server/__tests__/platform/http/cors.test.ts
 M apps/server/src/contracts/frontier-authoring/design-language.ts
 M apps/server/src/contracts/frontier-authoring/design-program.ts
 M apps/server/src/features/ai/adapters/outbound/codex-cli-agent.adapter.ts
 M apps/server/src/features/ai/domain/ai.types.ts
 M apps/server/src/features/frontier-authoring/adapters/outbound/a0-realization-prompt.ts
 M apps/server/src/features/frontier-authoring/domain/compiler/resolveDesignValues.ts
 M apps/server/src/features/frontier-dev/domain/dev-generation-profile.ts
 M apps/server/src/features/frontier-layout/application/solveCandidateLayout.ts
 M apps/server/src/platform/http/server.ts
```

## Graph

- CRY-201 — blockers: none
- CRY-202 — blockers: CRY-201
- CRY-203 — blockers: CRY-201
- CRY-204 — blockers: CRY-202, CRY-203
- CRY-205 — blockers: CRY-204

## Recovery ledger

## Baseline verification

- Product live-draft: 4 files / 84 tests PASS; type errors: none.
- Shared canonical JSON: 9 tests PASS.
- Engine native resource contract: 26 tests PASS; type errors: none.
- Server draft stream/contracts/routes: 3 files / 79 tests PASS; type errors: none inside the test run.
- Workspace candidate baseline: 48 PASS / 3 FAIL because the existing experimental binary patch emits two document updates where atomic commit expects one.
- Workspace and server `check-types`: FAIL only at the two known `Uint8Array | readonly number[]` incompatibilities in candidate immutable-resource comparison.
- These failures overlap CRY-201's explicit hard-cut acceptance criteria and are load-bearing RED evidence, not unrelated baseline failures.

### CRY-201

- status: complete
- base: 7a630b6fe51b6dee5221764990e237ad2c81eb81
- tracker: Done (updated 2026-08-23 after independent verification)
- dispatch: complete
- server commit: 260dc6b382af4e396c5925909e6d1ca65f7de32d
- root commits: 10df104829e2e026e015d1bd86cb763af72c0a02, fb2618238516b95bcfffa517cbce3ee8b063c610, 1d3d11f8b17dbc3b9f4fdd6d0b461829a3191ed0
- report commit: 4ae486f7edc378321798c4e5d9739eec9adaa634
- report: `.superpowers/ticket-driven/linear-parent-cry-200-manifest-7b545cb2-26f2-4ed-d6e7401059/reports/CRY-201.md`
- implementer verification: server 5/5; engine 3861/3861; affected workspace 9/9; affected product 64/64; affected typecheck/lint/build PASS; Standards PASS; Spec PASS.
- independent verification: product 64/64, engine manifest 4/4, workspace binary/snapshot 10/10, server 5/5; product/engine/workspace/server typecheck PASS; product/engine/workspace/server lint PASS; root and server diff-check PASS.
- preserved baseline: full workspace has 7 stable failures in unchanged files; full product has 2 stable environment WASM-fetch failures in unchanged `loadRenderCore.test.ts`.
- deferred concern: CRY-202 must eliminate or justify and measure the source snapshot, materialization, and per-logical-use body copies; CRY-201 establishes only one-revision correctness and ownership.

### CRY-202

- status: complete
- base: 0ad811bb9
- tracker: Done (updated 2026-08-23 after independent verification)
- dispatch: complete
- root commits: 9ed62661a, 9573ba1f0, d98f460ef, a96a06d0e
- report commit: 6b39a4def
- report: `.superpowers/ticket-driven/linear-parent-cry-200-manifest-7b545cb2-26f2-4ed-d6e7401059/reports/CRY-202.md`
- implementer verification: affected Product 75/75; affected Workspace 36/36; full Engine 3861/3861; inherited server 5/5; affected typecheck/lint/build PASS; Standards PASS; Spec PASS.
- independent verification: Product 75/75 in `NODE_ENV=development`; Workspace 36/36 in `NODE_ENV=development`; Engine manifest 4/4; Product/Workspace typecheck and lint PASS; root diff-check PASS.
- independent Yjs sensitivity: embedded non-empty `Uint8Array` in an ordinary object fails under exact Yjs 13.6.30/lib0 0.2.117 development freeze; direct-binary `fontBodies` plus logical metadata round-trips through Yjs successfully.
- deterministic warm counters: after each of three real-Inter cumulative revisions, residency 1, resolutions 2, hashes 2, ownership copies 2, unique physical bodies 2; storage/network/raw-Tauri 0.
- preserved baseline: full Workspace has the same 7 unrelated failures; full Product has the same 2 environment WASM-fetch failures.
- capability boundary: real Inter upright/italic and renderer-consumed `wght` via 400/700 are proven; arbitrary axes and a second family are intentionally not claimed.

### CRY-203

- status: complete
- base: 8159aaae9
- tracker: Done (updated 2026-08-24 after independent verification)
- dispatch: complete
- root commits: 59600393b, 78a0365d6
- report commit: 61f2fd615
- report: `.superpowers/ticket-driven/linear-parent-cry-200-manifest-7b545cb2-26f2-4ed-d6e7401059/reports/CRY-203.md`
- implementer verification: Product+adapter 88/88; Engine 11/11 focused and 3866/3866 broad; Workspace 3/3 focused; typecheck/lint/build/boundaries PASS; Standards PASS; Spec PASS.
- independent verification: Product 88/88 in `NODE_ENV=development`; Engine 11/11; Workspace 3/3 in `NODE_ENV=development`; Product/Engine/Workspace typecheck and lint PASS; root diff-check PASS.
- measured SHA decision: exact two Inter bodies over seven repeats; synchronous median 28.766 ms vs WebCrypto 0.975 ms, identical digests; WebCrypto also enables cancellable waiting without late store publication.
- preserved baseline: full Workspace has the same 7 unrelated failures; full Product has the same 2 environment WASM-fetch failures.

### CRY-204

- status: complete
- base: 679a116d7
- tracker: Done (updated 2026-08-24 after independent verification)
- dispatch: complete
- server commits: 4756bfb98f280cc6b6cd4c28d8d346f3929540ad, 7ab2b4e36d3858871508d8f75f189e56c451670e
- root commits: 407f8ddb5, 71985d90dd347de78de6ac61c40394e462e516d2
- report: `.superpowers/ticket-driven/linear-parent-cry-200-manifest-7b545cb2-26f2-4ed-d6e7401059/reports/CRY-204.md`
- implementer verification: Product 124/124; Server 79/79 focused; Engine digest 3/3; Workspace queued CAS 1/1; all typecheck/lint/build/boundary gates PASS; Standards PASS; Spec PASS.
- independent verification: Product 124/124 in `NODE_ENV=development`; Engine digest 3/3; Workspace queued CAS 1/1 in `NODE_ENV=development`; non-Codex Server CRY-204 inventory 79/79. The two Codex composition tests reproduce the documented unrelated dirty fixture drift at `_sectionFixtures.ts` (`request.schema` undefined) and time out.
- exact authority proof: 128 identity/lease combinations authorize exactly one; bounded 40-run event sequences never authorize an older revision; preview and Keep share the exact prepared candidate by reference; queued document revision CAS runs before staging.
- exact Inter proof: three cumulative revisions Keep, reopen, and export only the terminal nodes/text with four logical Inter uses backed by two physical bodies; the obsolete header is absent.
- preserved baseline: full Workspace has 7 existing failures; full Product has 2 WASM-fetch failures; full Server has 5 unrelated dirty-WIP failures; one heavy Engine performance test passes 5/5 in isolation after full-suite timeout.

### CRY-205

- status: merge-ready with deferred post-merge proof
- base: 61caa32cb
- tracker: In Progress (confirmed 2026-08-24)
- dispatch: implementation and review complete
- server commit: 87027110106101ba507ec585ad778f491f926a91
- root commit: 52c6749af796d92240b504a5a5d2d8d7e0106aaf
- report: `.superpowers/ticket-driven/linear-parent-cry-200-manifest-7b545cb2-26f2-4ed-d6e7401059/reports/CRY-205.md`
- independent verification: Product focused 51/51; Server focused 30/30; Product and Server typecheck/lint PASS; Server build PASS; production bundle boundary PASS after the expected sandbox-only IPC rerun outside the sandbox; root/server diff-check PASS.
- review: Standards PASS; Spec PASS_WITH_DEFERRED_PROOF; no actionable implementation findings remain.
- real application proof: GPT-5.6 Sol emitted and projected 5 cumulative revisions; Keep succeeded; four logical Inter uses were backed by two physical bodies and warm resource counters stayed constant; exact isolated processes and ports were cleaned up.
- deferred by explicit user decision for post-merge verification: simple-text E2E, non-destructive direct-route reopen, interactive generated-text font edits, completed native save/export, and repeated exact packaged timing/stall/RSS/transfer measurements. Tracker remains In Progress and these are not claimed complete.
- isolated application identity: product `Crystal CRY-205 5205`, bundle ID `com.crystal.design.cry205`, API 5205, E2E side-channel 5206, Appium 5207; packaged frontend has no Vite port.
- screenshot rule: capture the exact application window element from the dedicated automation session, never the desktop/currently visible screen.
- preflight gaps to prove/fix minimally: packaged E2E must admit the existing AI chat without enabling it in normal production; measurements must be exposed through an E2E-only observer; model discovery must inherit the user's existing local CLI auth and executable path without collecting credentials.

# Shared Distributed Values Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give stroke weight and corner radius one property-neutral tagged-value construction API across the root repository and `glaze-ai`.

**Architecture:** `@repo/shared` owns the generic uniform, per-side, and per-corner structural branches. Paint and engine compose only the variants valid for their domains, while import/export/renderer/AI boundaries translate external scalar or tuple representations exactly once.

**Tech Stack:** TypeScript, Vitest, pnpm workspaces, Yjs scene serialization, Rust/TypeScript render boundary, git submodule PR workflow.

---

## Execution rules

- Use red-green-refactor. Tests for the new shared API and canonical corner model must fail before production edits.
- Add no compatibility aliases, scalar/tuple decode path, or migration code.
- Preserve scalar/per-corner ergonomics only at genuine external API boundaries.
- Never stage or commit the root `.private/glaze-ai` gitlink.
- After each commit, run `git diff --check`, inspect the complete diff, and ask whether the model looks planned from day zero.

### Task 1: Shared structural constructors

**Files:**
- Create: `packages/shared/src/utils/cornerValues.ts`
- Create: `packages/shared/src/utils/distributedValue.ts`
- Create: `packages/shared/__tests__/utils/distributedValue.test.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] Write tests for `uniformValue`, `perSideValue`, `perCornerValue`, named corner ordering, and defensive aggregate copies.
- [ ] Run the focused shared test and confirm RED because the module does not exist.
- [ ] Implement the minimal shared types and constructors and export them.
- [ ] Run shared focused tests and typecheck; confirm GREEN.
- [ ] Commit as `feat(shared): model distributed values`.

### Task 2: Stroke weight adopts the shared API

**Files:**
- Modify: `packages/paint/src/types/stroke.ts`
- Modify: `packages/paint/src/styles/strokeWeight.ts`
- Modify: `packages/paint/src/styles/index.ts`
- Modify: all root consumers/tests of `uniformStrokeWeight` and `perSideStrokeWeight`
- Modify: `.private/glaze-ai/packages/ai/src/agent/render-agent/figma-api/graph.ts`
- Modify: `.private/glaze-ai/packages/ai/src/agent/render-agent/figma-api/updateNode.ts`
- Modify: `.private/glaze-ai/packages/ai/src/agent/catalog/components/{bottomNav,button,inputField}.ts`
- Modify: `.private/glaze-ai/packages/ai/src/experiments/autocomplete/demo/build.ts`
- Test: `.private/glaze-ai/packages/ai/__tests__/agent/render-agent/figma-api/{graph,updateNode.write-fanout}.test.ts`
- Test: the focused AI catalog/demo tests already changed on `agent/stroke-weight-contract`

- [ ] Add a failing paint architecture test which asserts the old constructors are absent from the public barrel; confirm it fails while they are still exported.
- [ ] Compose `StrokeWeight` from shared branches, remove property-specific constructors, and update root consumers.
- [ ] Checkout the AI `agent/stroke-weight-contract` branch. Change focused AI tests to require shared construction and scalar projection through `strokeScalarWidth`; confirm RED against old AI production code.
- [ ] Update AI stroke producers/readers, run `pnpm --filter @repo/ai exec vitest run` for the listed tests, `pnpm --filter @repo/ai check-types`, then commit/push AI as `refactor(ai): share stroke value construction`.
- [ ] Run `pnpm --filter @repo/paint exec vitest run __tests__/styles/strokeWeight.test.ts`, `pnpm --filter @repo/paint check-types`, `pnpm --filter @repo/engine check-types`, `pnpm --filter @repo/renderer check-types`, and `pnpm --filter web check-types`.
- [ ] Run `rg -n "uniformStrokeWeight|perSideStrokeWeight" packages apps e2e .private/glaze-ai/packages/ai --glob '*.ts' --glob '*.tsx'`; expect no matches.
- [ ] Commit only root files as `refactor(paint): share stroke value constructors`; verify `git diff --cached --submodule=short` contains no `.private/glaze-ai`.

### Task 3: Canonical corner radius adopts the tagged API

**Files:**
- Modify: `packages/engine/src/nodes/types.ts`
- Create: `packages/engine/src/nodes/components/CornerRadius.ts`
- Create: `packages/engine/src/scene/cornerRadiusSchema.ts`
- Create: `packages/engine/__tests__/nodes/components/cornerRadius.test.ts`
- Create: `packages/engine/__tests__/scene/cornerRadiusRoundTrip.test.ts`
- Modify: `packages/engine/src/nodes/{defaults,clone,index}.ts`
- Modify: `packages/engine/src/scene/{nodeWrites,shadow}.ts`
- Modify: `packages/engine/src/variables/{apply,binding/writeBack}.ts`
- Modify: `packages/engine/src/{paths/geometry,svg-export/emitPaint,svg-export/emitShape}.ts`
- Modify: `packages/renderer/src/interactions/gestures/CornerRadiusInteraction.ts`
- Modify: `packages/renderer/src/{accessibility/contextualControls,interactions/helpers/selectionHitGeometry}.ts`
- Modify: `packages/renderer/src/render-core/{chrome/collectCornerHandlesChrome,delta/collectNodeSections,preview/PresenceModifierBridge}.ts`
- Modify: `apps/web/src/features/editor/ui/properties/hooks/useCornerRadius.ts`
- Modify: `apps/web/src/features/{figma-import/convertNode,web-import/convert/convertWebLayers}.ts`
- Modify: `apps/web/src/features/plugin-host/core/pluginBackend.ts`
- Modify: the focused tests paired with those engine, renderer, and web modules
- Modify: `.private/glaze-ai/packages/ai/src/agent/{emit/ops,theme/extract/radii}.ts`
- Modify: `.private/glaze-ai/packages/ai/src/agent/render-agent/figma-api/{graph,updateNode}.ts`
- Modify: `.private/glaze-ai/packages/ai/src/experiments/autocomplete/{demo/build,detectors/tokenConformance}.ts`
- Modify: focused AI tests paired with those modules

- [ ] Write failing engine tests for constructors/helpers, default tagged values, Yjs round-trip, and rejection of scalar, tuple, malformed, negative, `NaN`, and infinite values.
- [ ] Introduce `CornerRadius = UniformValue<number> | PerCornerValue<number>` plus domain helpers for tuple conversion, addressed reads/writes, mapping, cloning, and equality. Do not let consumers branch on tuple indices.
- [ ] Implement the canonical-only decoder and route Yjs reads through it; throw `SceneSchemaError` on invalid persisted values.
- [ ] Convert genuine external scalar/tuple inputs once at adapters and fixed renderer outputs once at wire boundaries. Keep server web-import contracts, universal-plugin IR, Figma raw types, Glaze plugin surface DTOs, and delta/Rust float4 formats unchanged.
- [ ] Change focused AI tests to require tagged engine values while retaining scalar/mixed Figma facade behavior; confirm RED, update the listed AI boundaries, run focused AI tests/typecheck, then commit/push AI as `refactor(ai): normalize engine corner radii`.
- [ ] Run `pnpm --filter @repo/engine exec vitest run __tests__/nodes/components/cornerRadius.test.ts __tests__/scene/cornerRadiusRoundTrip.test.ts __tests__/variables/binding/writeBack.test.ts __tests__/svg-export/emitShape.perSideStroke.test.ts __tests__/svg-export/fidelity.test.ts __tests__/svg-export/serialize.test.ts` and `pnpm --filter @repo/engine check-types`.
- [ ] Run `pnpm --filter @repo/renderer exec vitest run __tests__/accessibility/contextualControls.test.ts __tests__/interactions/CornerRadiusInteraction.fork.test.ts __tests__/interactions/cornerRadiusHitGeometry.test.ts __tests__/render-core/chrome/collectCornerHandlesChrome.test.ts __tests__/render-core/delta/DeltaSerializerV2.test.ts __tests__/render-core/delta/invariants/delta.invariants.test.ts __tests__/render-core/preview/PresenceModifierBridge.test.ts` and `pnpm --filter @repo/renderer check-types`.
- [ ] Run `pnpm --filter web exec vitest run __tests__/features/editor/properties/hooks/useCornerRadius.dom.test.tsx __tests__/features/figma-import/convertNode.test.ts __tests__/features/web-import/convert/convertWebLayers.test.ts __tests__/plugin-host/pluginBackend.test.ts`, `pnpm --filter web check-types`, `pnpm --filter @glaze/universal-plugin test`, and `pnpm --filter @glaze/universal-plugin check-types`.
- [ ] Run `rg -U -n "cornerRadius\s*:\s*\{\s*cornerRadius\s*:\s*(?:-?[0-9]|\[)" packages/engine/src packages/renderer/src apps/web/src .private/glaze-ai/packages/ai/src --glob '*.ts' --glob '*.tsx'`; expect no matches. This multiline audit intentionally excludes boundary-format packages (`apps/server`, `packages/server/api-contracts`, `packages/plugins/universal-plugin`) and tests which exercise decoder rejection.
- [ ] Run `rg -U -n "(?:typeof\s+[^;\n]*cornerRadius[^;\n]*===\s*['\"]number['\"]|Array\.isArray\([^)]*cornerRadius)" packages/engine/src packages/renderer/src apps/web/src .private/glaze-ai/packages/ai/src --glob '*.ts' --glob '*.tsx'`. The only allowed matches are conversion functions reading the unchanged raw Figma/web-import/plugin DTOs; record each surviving path in progress before commit.
- [ ] Commit only root files as `refactor(engine): normalize corner radius values`; verify the cached diff contains no `.private/glaze-ai`.

### Task 4: Final architecture and regression gate

- [ ] Run `pnpm --filter @repo/shared test`, `pnpm --filter @repo/paint test`, `pnpm --filter @repo/engine test`, `pnpm --filter @repo/renderer test`, and the affected web/universal-plugin/AI suites.
- [ ] Run typechecks for shared, paint, engine, renderer, workspace, universal-plugin, web, E2E, and AI.
- [ ] Repeat both scoped static searches from Tasks 2–3 and inspect every allowed boundary match.
- [ ] Inspect root and AI diffs for duplicated conversion logic and move it to the owning boundary helper.
- [ ] Verify root index excludes `.private/glaze-ai` and restore the local submodule checkout to the pinned commit.
- [ ] Append exact results and known unrelated failures to `.superpowers/sdd/progress.md`.
- [ ] Continue with Task 9 of `2026-07-19-human-input-primitives.md`.

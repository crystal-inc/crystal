# Layout Solver Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> task-by-task. The controller owns git and review. Steps use checkbox (`- [ ]`) syntax for
> tracking.

**Goal:** Turn one compiled `DesignProgramV1` into replay-proven generated geometry, bind its legal
placement, derive a hash-closed full-scene resolved layout, render only that resolved geometry, and
run the shared qualification evaluator in an honest prepublication phase.

**Architecture:** Geometry has two deliberately different authorities. Generated-only projection
is converted into canonical pre-placement `updateComponent(transform)` operations and proven by an
independent materialization replay. Placement then produces the authored post-placement snapshot.
A second full-scene projection is derived evidence only: normalized patches are independently
applied to the authored snapshot to create a resolved snapshot, without turning host reflow into
candidate operations. Qualification opens named authored/resolved views; render and Tier B geometry
consume resolved state, while operation, source-map, placement, and protected-node checks consume
authored state. One factory-closed pipeline builds non-fabricated prepublication evidence and calls
the shared evaluator exactly once.

**Tech Stack:** TypeScript, zod strict schemas, vitest, `@fast-check/vitest`, existing compiler,
`@repo/workspace` materialization/placement, `@repo/renderer` `SceneGeometryProjection`, native scene
serialization, canonical hashing, and bounded runtime timers. No new third-party dependency.

## Global constraints

- The approved design is
  `docs/superpowers/specs/2026-08-08-layout-solver-design.md`; do not rediscover or widen it.
- The model states intent. No aesthetic scorer, search, ranking, overlap optimizer, Cassowary/IP
  solver, visual judge, or coordinate-authored alternative enters this plan.
- Generated-only projection may read and patch only compiler-source-mapped native ids. Full-scene
  projection may derive host transforms only inside resolved evidence; host updates never enter the
  candidate operation stream.
- Existing renderer callers retain their ambient compatibility defaults. The frontier adapter must
  provide explicit text measurement, font-coverage/fallback resolution, segmentation, code-unit
  comparison, auto-layout baseline oracle, and exact stage profile; it may not fall back to Canvas,
  DOM, `OffscreenCanvas`, ambient `Intl.Segmenter`, mutable font-registry/HarfBuzz state, global
  active text-layout source, locale collation, or runtime stage discovery.
- Geometry operations are complete `updateComponent` transform values, in generated insertion
  order, before the first placement operation. Source map and compiler diagnostics remain exact.
- Both projection phases are bounded and fail on non-convergence. Returned patches are untrusted.
- Resolved layout is reproduced by independently applying normalized patches to a fresh parsed
  authored snapshot. Changed transforms and patches form an exact bijection; foreign, duplicate,
  partial, no-op, or unapplied patches refuse.
- Top-level placement roots remain page roots. Child-slot roots remain exact direct children at the
  authorized terminal slot/order, including under horizontal and vertical auto-layout.
- `QualificationEvidence` for commit remains terminal and strict. Prepublication evidence is a
  distinct type with `gates: 'not-evaluated'` and no fabricated Tier A/Tier B result or human floor.
- Prepublication evaluation skips only the self-referential A9/A12 gate-terminal predicate. Commit
  evaluation preserves all current checks.
- `CandidateGateEvaluationV1.phase` is mandatory. The Gate Repair Edge accepts only
  `phase: 'prepublication'` reports.
- `CandidateGatePipelinePort.bindingHash` transitively binds layout policy, placement, render,
  evidence/context, stage ceilings, and `PrepublicationGateEvaluatorBindingV1`; it never hashes
  `GateRepairPolicy` back into itself.
- The current rasterizer/export skeleton is not a canonical-render implementation. Tests inject a
  strict fake `PreSolvedCandidateRenderPort`; production composition remains unregistered until a
  real transport satisfies that port.
- One positive safe-integer deadline is monotonic across all stages. Timeout/invalid port output,
  and cancellation where a port explicitly supports it, throw one bounded typed pipeline error and
  never become a gate finding. Do not claim cooperative cancellation for existing local ports.
- No workspace commit, durable artifact publication, event append, visible editor mutation, P7/A13
  behavior, copy-risk decision, or Gate Repair targeting change belongs here.
- Tests below are assertion contracts. Write their code in the running test tool and execute every
  named mutation; do not paste finished test bodies from this plan.
- Per-task verification includes scoped tests, explicit typecheck, lint, direct exit codes, and
  clean exact-range review. Final verification includes the complete server and affected renderer
  suites.
- Git is controller-only. Preserve the inherited untracked
  `apps/server/.private/glaze-server/apps/server/src/features/frontier-qualification/frontier-qualification.module.ts`.
  Never stage `apps/server/.private/`, `.private/glaze-ai`, or the superproject
  `.private/glaze-server` pointer.
- Private-repo reads/staging use `source scripts/sub-git.sh; sub_git .private/glaze-server ...`.
  Stage exact paths. The renderer commit in the superproject must exist before the private repo's
  `.private/glaze` gitlink is advanced to it.

---

## Scope check

The product dependency slices remain:

1. Direction Planner — complete.
2. Per-section Realization — complete.
3. Gate Repair Edge — complete.
4. **This plan** — deterministic authored/resolved geometry inside the gate pipeline.
5. `2026-08-08-presentation-and-edit-capture.md` — diversity-only ordering and edit capture.

This plan ends at a typed prepublication gate report returned to the existing Gate Repair Edge. It
does not publish a candidate or insert it into the document.

## File structure

### Outer renderer repository

| File | Responsibility |
|---|---|
| `packages/renderer/src/geometry-projection/environment.ts` | explicit runtime measurement, coverage/fallback, segmentation, ordering, and stage environment |
| `packages/renderer/src/geometry-projection/projectSceneGeometry.ts` | public read-only projection boundary returning normalized candidate patches |
| `packages/renderer/src/geometry-projection/index.ts` | narrow server-safe export surface |
| `packages/renderer/src/shapes/text/{measure,wrap,truncate,layout}.ts` | thread the explicit text environment while retaining defaults |
| `packages/renderer/src/shapes/text/graphemeBoundaries.ts` | ambient compatibility segmenter plus injected deterministic function contract |
| `packages/renderer/src/shapes/text/layoutInternals/coverageSplit.ts` | injected coverage/fallback resolver with ambient compatibility default |
| `packages/renderer/src/systems/autoLayoutBaseline.ts` | injected baseline oracle with ambient compatibility default |
| `packages/renderer/src/systems/SceneGeometryProjection.ts` | environment-aware stage construction and ordering |
| `packages/renderer/src/systems/sceneGeometry/{defaultStages,readPlan}.ts` | stage factory and injected code-unit comparator |
| `packages/renderer/package.json` | export `./geometry-projection` |
| `packages/renderer/__tests__/geometry-projection/*.test.ts` | explicit-environment and public-boundary proofs |

### Private server repository

| File | Responsibility |
|---|---|
| `apps/server/src/contracts/frontier-layout/projectionEnvironment.ts` | strict serializable environment identity |
| `apps/server/src/contracts/frontier-layout/layoutPolicy.ts` | solver policy, geometry pass ceilings, and policy hash |
| `apps/server/src/contracts/frontier-layout/pipelinePolicy.ts` | atomic millisecond stage ceilings and hash |
| `apps/server/src/contracts/frontier-layout/layoutArtifacts.ts` | solved compilation, solution, normalized patches, and resolved evidence |
| `apps/server/src/contracts/frontier-layout/renderPolicy.ts` | strict scale/viewport/background/PNG output policy and hash |
| `apps/server/src/contracts/frontier-layout/index.ts` | contract exports |
| `apps/server/src/contracts/frontier-qualification/{decision-manifest,gateEvaluation}.ts` | distinct pending manifest and phase-tagged gate report |
| `apps/server/src/contracts/frontier-qualification/prepublication.ts` | strict prepublication seed/context leaf contracts |
| `apps/server/src/contracts/frontier-qualification/gateEvaluatorBinding.ts` | evaluator/report/scene/phase/Tier-A version closure |
| `apps/server/src/features/frontier-layout/domain/ports/*.ts` | geometry, placement, render, and evidence-builder seams |
| `apps/server/src/features/frontier-layout/domain/layoutPipelineError.ts` | bounded pipeline failure taxonomy |
| `apps/server/src/features/frontier-layout/application/solveCandidateLayout.ts` | generated-only projection, operation reification, and replay proof |
| `apps/server/src/features/frontier-layout/application/resolvePlacedCandidateLayout.ts` | patch normalization, independent application, and resolved evidence |
| `apps/server/src/features/frontier-layout/adapters/outbound/renderer-candidate-geometry-projection.adapter.ts` | bound real renderer projection adapter |
| `apps/server/src/features/frontier-layout/adapters/outbound/workspace-candidate-placement.adapter.ts` | bound wrapper around `bindCandidatePlacement` |
| `apps/server/src/features/frontier-layout/adapters/outbound/prepublication-qualification-evidence.adapter.ts` | factory-closed in-memory evidence graph |
| `apps/server/src/features/frontier-layout/adapters/outbound/layout-candidate-gate-pipeline.adapter.ts` | one monotonic solve/place/resolve/render/evaluate composition |
| `apps/server/src/features/frontier-qualification/domain/{evidence,scene,evaluateCandidateGates}.ts` | phase-specific evidence and authored/resolved views |
| `apps/server/src/features/frontier-qualification/domain/tier-a/*.ts` | authored authority, phase-aware A9/A12, and resolved closure |
| `apps/server/src/features/frontier-qualification/domain/tier-b/{context,runner}.ts` | resolved geometry only |
| `apps/server/src/features/frontier-realization/domain/ports/candidate-gate-pipeline.port.ts` | prepublication-only return type |
| `apps/server/src/features/frontier-realization/application/realizeDesignProgramWithGateRepair.ts` | reject non-prepublication pipeline reports |
| `packages/renderer` | committed symlink to `.private/glaze/packages/renderer` |
| `apps/server/package.json`, `pnpm-lock.yaml` | declared `@repo/renderer` workspace dependency |

---

### Task 1: Freeze phase, policy, evidence, and binding contracts

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/contracts/frontier-layout/projectionEnvironment.ts`
- Create: `apps/server/src/contracts/frontier-layout/layoutPolicy.ts`
- Create: `apps/server/src/contracts/frontier-layout/pipelinePolicy.ts`
- Create: `apps/server/src/contracts/frontier-layout/layoutArtifacts.ts`
- Create: `apps/server/src/contracts/frontier-layout/renderPolicy.ts`
- Create: `apps/server/src/contracts/frontier-layout/index.ts`
- Create: `apps/server/src/contracts/frontier-qualification/prepublication.ts`
- Create: `apps/server/src/contracts/frontier-qualification/gateEvaluatorBinding.ts`
- Modify: `apps/server/src/contracts/frontier-qualification/decision-manifest.ts`
- Modify: `apps/server/src/contracts/frontier-qualification/gateEvaluation.ts`
- Modify: `apps/server/src/contracts/frontier-qualification/index.ts`
- Modify: `apps/server/src/contracts/frontier-realization/gateRepairTrace.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/evaluateCandidateGates.ts`
- Modify: `apps/server/src/features/frontier-realization/domain/ports/candidate-gate-pipeline.port.ts`
- Modify: `apps/server/src/features/frontier-realization/application/realizeDesignProgramWithGateRepair.ts`
- Create/modify tests under:
  `apps/server/__tests__/contracts/{frontier-layout,frontier-qualification,frontier-realization}` and
  `apps/server/__tests__/features/frontier-qualification` and
  `apps/server/__tests__/features/frontier-realization`

**Interfaces and exact authority:**

- `ProjectionEnvironmentV1` serializes `profileVersion`, `textMetricProfile`,
  `fontCoverageProfile`, `baselineOracleProfile`, `graphemeProfile`, `idOrderingProfile`, and ordered
  `stageProfile`; its hash identifies the runtime functions supplied by the adapter, not ambient
  runtime state.
- `LayoutSolverPolicyV1` closes over solver version, generated/full pass ceilings, geometry adapter
  binding, materialization binding, environment hash, geometry bounds, and diagnostic/patch limits.
- `CandidateGatePipelineStageCeilingsV1` is a separate strict top-level contract with positive
  safe-integer millisecond fields `initialMaterializationMs`, `generatedProjectionMs`,
  `solvedReplayMs`, `placementMs`, `resolvedProjectionMs`, `renderMs`, `evidenceMs`, and
  `qualificationMs`, plus a canonical hash. It is not part of `LayoutSolverPolicyV1`.
- `PreSolvedCandidateRenderPolicyV1` strictly closes over policy version, bounded positive-integer scale,
  candidate-root viewport/crop mode and maximum bounds, transparent or canonical solid-sRGB
  background, PNG format, color space, and alpha semantics. `renderPolicyHash` is canonical.
- `SolvedDesignProgramCompilationV1` contains original diagnostics/source map plus exact compiler
  operations followed by transform operations. Its parser proves the source map and diagnostics
  are unchanged and no placement operation is present.
- `LayoutSolutionV1` contains all D4 members and `solutionHash`; every digest is recomputed.
- `ResolvedLayoutEvidenceV1` contains authored base/resource/policy/environment/projection hashes,
  ordered complete transform patches, pass/diagnostics, resolved snapshot/hash, and evidence hash.
  The parser enforces serialized exactness and hash closure; authored/resolved relational closure and
  application-level patch replay are Task 3.
- Keep terminal `CandidateDecisionManifestSchema` and `parseCandidateDecisionManifest` strict for
  commit. Add a distinct `PrepublicationCandidateDecisionManifestSchema` whose only gate state is
  `not-evaluated`; do not widen the commit parser.
- Add `phase: 'commit' | 'prepublication'` to `CandidateGateEvaluationV1` and a strict
  `parsePrepublicationCandidateGateEvaluation` projection. Gate-repair trace and port types accept
  only the prepublication projection.
- In this contract task, make the existing shared evaluator emit `phase: 'commit'` so the current
  commit path remains green. Task 4 adds the prepublication evidence overload and phase routing;
  there is never an intermediate phase-less report.
- `PrepublicationGateEvaluatorBindingV1` hashes exact report contract, dual-scene contract,
  phase-routing version, `TIER_A_RUNNER_VERSION`, and one Tier B runner/context/registry/calibration/
  routing composition version. Discipline policy continues to bind individual Tier B detector
  versions.
- `PrepublicationQualificationSeedV1` contains policy/copy-risk/lineage/template facts plus
  `floor: { kind: 'not-evaluated' }`; no qualification result, pass boolean, or finding is legal.

- [ ] **Step 1: Write failing strict-contract and phase tests**

| Must assert | Mutation that must break it |
|---|---|
| every schema rejects unknown keys/accessors/sparse arrays/unsafe or non-finite numbers/invalid hashes | loosen any shared bounded parser or `.strict()` |
| environment/policy/solution/resolved-evidence hashes change when any member changes | omit each member from canonical body one at a time |
| pass/patch/diagnostic bounds admit exact maxima and reject max + 1 | remove or shift each bound |
| every stage ceiling is a positive safe-integer millisecond value within timer bounds and changes the ceilings hash | admit zero/fraction/unsafe/max + 1, omit a field, or confuse pass count with milliseconds |
| every render-policy scale/viewport/crop/bounds/background/output/color-space/alpha member changes `renderPolicyHash` | omit a field, accept unknown output, or derive policy inside renderer |
| solved compilation preserves exact source map/diagnostics and has only compiler ops then transform updates | mutate source map, reorder diagnostics, inject placement, or insert geometry before compiler tail |
| prepublication manifest admits only `not-evaluated`; commit manifest still admits only `ok/failed` | share a widened gate enum between both parsers |
| prepublication seed has no qualification/floor outcome fields | inject Tier A/Tier B booleans, findings, or human floor |
| every gate report carries a phase; prepublication parser rejects commit | remove phase or call generic parser at the Gate Repair boundary |
| gate-repair trace initial/final reports are prepublication only | inject a valid commit-phase report |
| evaluator binding changes with report/scene/phase/Tier-A and Tier-B composition versions | omit report/scene/phase/Tier-A or Tier-B runner/context/registry/calibration/routing version |
| `LayoutSolverPolicyV1` never contains placement/render/evidence/context or `GateRepairPolicy` | add a downstream binding or policy back-reference |

- [ ] **Step 2: Run the scoped tests and confirm missing symbols fail**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-layout \
  __tests__/contracts/frontier-qualification/gateEvaluation.test.ts \
  __tests__/contracts/frontier-qualification/qualification-artifacts.test.ts \
  __tests__/contracts/frontier-realization/gateRepairTrace.test.ts \
  __tests__/features/frontier-qualification/domain/evaluateCandidateGates.test.ts \
  __tests__/features/frontier-qualification/frontier-qualification.composition.test.ts \
  __tests__/features/frontier-realization/realizeDesignProgramWithGateRepair.test.ts
```

- [ ] **Step 3: Implement parsers, canonical hashes, phase projections, and Gate Repair closure**

Do not implement projection, prepublication evidence construction, or pipeline orchestration in
this task. The existing evaluator adds only its explicit commit phase. The Gate Repair application
reparses the port result with
`parsePrepublicationCandidateGateEvaluation` before targeting.

- [ ] **Step 4: Execute every named mutation, record the failing assertion, revert, and return green**

- [ ] **Step 5: Verify and commit the exact private paths**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-layout \
  __tests__/contracts/frontier-qualification \
  __tests__/contracts/frontier-realization \
  __tests__/features/frontier-qualification \
  __tests__/features/frontier-realization
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-layout \
  apps/server/src/contracts/frontier-qualification/decision-manifest.ts \
  apps/server/src/contracts/frontier-qualification/gateEvaluation.ts \
  apps/server/src/contracts/frontier-qualification/prepublication.ts \
  apps/server/src/contracts/frontier-qualification/gateEvaluatorBinding.ts \
  apps/server/src/contracts/frontier-qualification/index.ts \
  apps/server/src/contracts/frontier-realization/gateRepairTrace.ts \
  apps/server/src/features/frontier-qualification/domain/evaluateCandidateGates.ts \
  apps/server/src/features/frontier-realization/domain/ports/candidate-gate-pipeline.port.ts \
  apps/server/src/features/frontier-realization/application/realizeDesignProgramWithGateRepair.ts \
  apps/server/__tests__/contracts/frontier-layout \
  apps/server/__tests__/contracts/frontier-qualification \
  apps/server/__tests__/contracts/frontier-realization \
  apps/server/__tests__/features/frontier-qualification \
  apps/server/__tests__/features/frontier-realization
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): freeze layout pipeline contracts"
```

---

### Task 2: Inject deterministic renderer inputs and prove generated-only replay

**Repositories:** outer renderer first, then `.private/glaze-server`

**Outer renderer files:**

- Create: `packages/renderer/src/geometry-projection/environment.ts`
- Create: `packages/renderer/src/geometry-projection/projectSceneGeometry.ts`
- Create: `packages/renderer/src/geometry-projection/index.ts`
- Modify: `packages/renderer/src/shapes/text/measure.ts`
- Modify: `packages/renderer/src/shapes/text/graphemeBoundaries.ts`
- Modify: `packages/renderer/src/shapes/text/wrap.ts`
- Modify: `packages/renderer/src/shapes/text/truncate.ts`
- Modify: `packages/renderer/src/shapes/text/layout.ts`
- Modify: `packages/renderer/src/shapes/text/layoutInternals/coverageSplit.ts`
- Modify: `packages/renderer/src/systems/SceneGeometryProjection.ts`
- Modify: `packages/renderer/src/systems/autoLayoutBaseline.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/defaultStages.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/readPlan.ts`
- Modify: `packages/renderer/package.json`
- Create/modify tests under `packages/renderer/__tests__/geometry-projection`,
  `packages/renderer/__tests__/shapes/text`, and `packages/renderer/__tests__/systems`

**Private server files:**

- Create: `packages/renderer` symlink to `../.private/glaze/packages/renderer`
- Modify: `apps/server/package.json`
- Modify: `pnpm-workspace.yaml`
- Modify: `pnpm-lock.yaml`
- Modify: `README.md`
- Create: `apps/server/src/features/frontier-layout/domain/ports/candidate-geometry-projection.port.ts`
- Create: `apps/server/src/features/frontier-layout/domain/ports/bound-candidate-materialization.port.ts`
- Create: `apps/server/src/features/frontier-layout/domain/ports/pipeline-stage-guard.port.ts`
- Create: `apps/server/src/features/frontier-layout/domain/layoutPipelineError.ts`
- Create: `apps/server/src/features/frontier-layout/adapters/outbound/renderer-candidate-geometry-projection.adapter.ts`
- Create: `apps/server/src/features/frontier-layout/adapters/outbound/bound-workspace-candidate-materialization.adapter.ts`
- Create: `apps/server/src/features/frontier-layout/application/solveCandidateLayout.ts`
- Create: `apps/server/src/features/frontier-layout/index.ts`
- Create/modify tests under `apps/server/__tests__/features/frontier-layout`

**Renderer boundary:**

- Add a runtime `GeometryProjectionEnvironment` carrying a fresh measure context factory,
  font-coverage/fallback resolver, segmentation function, explicit auto-layout baseline oracle,
  strict code-unit comparator, and exact ordered stage factory.
- Thread the optional environment through text wrapping, truncation, glyph advances, intrinsic text,
  invalidation sorting, depth sorting, and auto-layout frame sorting. Existing public calls omit it
  and retain current behavior.
- Export a narrow `projectSceneGeometry(graph, { environment, allowedNodeIds, maxPasses })` API. It
  never writes the graph and returns frozen ordered complete-transform patches, passes, and bounded
  diagnostics. `allowedNodeIds` builds a closed read view: foreign parents are absent and foreign
  children are invisible.
- The frontier adapter creates one explicit server profile with deterministic estimated metrics,
  deterministic coverage/fallback behavior independent of the mutable font registry, explicit
  baseline resolution using the same text environment rather than the active render source,
  segmentation algorithm/version, code-unit order, and exact five-stage sequence. It compares its
  binding to `ProjectionEnvironmentV1` and refuses mismatch/unavailability.

**Generated-only solution:**

- `solveCandidateLayout` names initial materialization, generated projection, and solved replay as
  three separate guarded dependencies/checkpoints through `PipelineStageGuardPort`; it does not hide
  them behind one opaque deadline. Task 5 supplies the monotonic implementation.
- Wrap the existing `CandidateMaterializationPort` in a frontier-layout adapter with an explicit
  `bindingHash`; do not add identity or layout facts to the existing frontier-run port. Reparse its
  untrusted result and compute generated root/subtree proof in the wrapper/application.
- Materialize original compiler operations against parsed frozen snapshot/resources under
  `candidate-create` authority.
- Derive ordered generated ids from the source map and creation stream; reject disagreement,
  duplicates, missing nodes, foreign ids, and roots whose generated parent is absent in neither
  representation.
- Project only that closed id set. Normalize only complete finite in-bounds transform patches.
- Emit one `updateComponent` transform operation per changed generated node in original generated
  insertion order; reject patch order as authority.
- Build a solved compilation with exact original source map/diagnostics and append geometry ops.
- Re-materialize solved operations from the original frozen target and require exact generated
  roots/ids, snapshot/subtree hashes, normalized patches, and solution-hash closure. The first
  projected graph is never authoritative.

- [ ] **Step 1: Write failing renderer and generated-solver tests**

| Must assert | Mutation that must break it |
|---|---|
| default renderer calls retain current text and geometry snapshots | replace compatibility defaults with frontier profile |
| explicit environment controls every measurement, coverage/fallback split, segmentation, baseline, id ordering, and stage call | leave any global `getMeasureContext`, font-registry/HarfBuzz read, active text-layout source, `graphemeBoundaries`, `localeCompare`, or default-stage read on the explicit path |
| perturbing Canvas/OffscreenCanvas/document/Intl/font registry/HarfBuzz/active text source/locale does not change frontier patches | consult any ambient facility after adapter construction |
| repeated explicit projection produces byte-equivalent ordered patches and diagnostics | iterate a Set/Map without normalized insertion/order rules |
| generated-only read hides every host parent/child while preserving candidate topology | expose a foreign node through `getNode` or `getChildIds` |
| nested hug/fill/text/wrap/alignSelf/constraints/auto-fit settle within the policy ceiling | omit any approved stage or change stage order |
| non-convergence returns bounded diagnostic and never patches the graph | write before diagnostic validation or accept the last pass |
| only generated complete finite bounded transforms become operations | accept foreign/non-transform/partial/NaN/infinite/out-of-range/no-op patch |
| geometry operations follow all compiler ops and precede placement | insert into compiler order or admit `placeCandidateRoot` |
| source map and diagnostics are exact references by value after parsing | rewrite source entries or discard diagnostics |
| independent replay reproduces generated roots/ids/subtree/snapshot/patch hashes | trust projected graph or first materialization |
| mutation of any solution member changes/rejects `solutionHash` | omit a D4 member |
| private workspace resolves the linked renderer from a frozen lockfile with exact mirrored catalog values | omit/drift `axios` or `testing.jsdom`, or rely on the outer workspace install |
| initial materialization, generated projection, and solved replay invoke distinct guard keys in order | use one opaque solve stage or omit a checkpoint |

- [ ] **Step 2: Run renderer tests and confirm missing environment APIs fail**

```bash
pnpm --filter @repo/renderer test -- \
  __tests__/geometry-projection \
  __tests__/systems/SceneGeometryProjection.test.ts \
  __tests__/systems/SceneGeometrySystem.text.test.ts \
  __tests__/shapes/text/layout.test.ts \
  __tests__/shapes/text/wrap.graphemes.test.ts \
  __tests__/shapes/text/truncation.test.ts
```

- [ ] **Step 3: Implement explicit renderer environment and public read-only projection**

Keep `prepareCandidateRenderGeometry` behavior unchanged for existing callers. Do not add server
contracts to the renderer package.

- [ ] **Step 4: Run renderer mutations, full renderer checks, then commit exact outer paths**

```bash
pnpm --filter @repo/renderer test
pnpm --filter @repo/renderer check-types
pnpm --filter @repo/renderer lint
git add \
  packages/renderer/src/geometry-projection \
  packages/renderer/src/shapes/text/measure.ts \
  packages/renderer/src/shapes/text/graphemeBoundaries.ts \
  packages/renderer/src/shapes/text/wrap.ts \
  packages/renderer/src/shapes/text/truncate.ts \
  packages/renderer/src/shapes/text/layout.ts \
  packages/renderer/src/shapes/text/layoutInternals/coverageSplit.ts \
  packages/renderer/src/systems/SceneGeometryProjection.ts \
  packages/renderer/src/systems/autoLayoutBaseline.ts \
  packages/renderer/src/systems/sceneGeometry/defaultStages.ts \
  packages/renderer/src/systems/sceneGeometry/readPlan.ts \
  packages/renderer/package.json \
  packages/renderer/__tests__/geometry-projection \
  packages/renderer/__tests__/shapes/text \
  packages/renderer/__tests__/systems
git diff --cached --check
git commit -m "feat(renderer): inject deterministic geometry environment"
```

Record the exact outer renderer commit before editing the private repo. Do not stage either outer
private submodule pointer.

- [ ] **Step 5: Write failing server solver/replay tests and add the declared renderer workspace link**

Use the committed renderer through `@repo/renderer/geometry-projection`; no deep relative import.
Update the lockfile with the repository's package manager, offline if the lock can be resolved from
the existing store. Because the private workspace uses `catalogMode: strict`, copy the exact outer
catalog values required by the newly linked renderer (`catalog.axios` and `catalogs.testing.jsdom`)
into `pnpm-workspace.yaml`; do not invent or drift versions. Verify the workspace graph with a
frozen-lockfile/offline install or equivalent lockfile validation. Advance the private repo's
`.private/glaze` gitlink to the exact outer renderer commit so a clean clone has the API; do not
leave it pointing at the pre-renderer commit. Because
the local checkout replaces that nested submodule with a symlink, the controller must stage the
gitlink with `update-index --cacheinfo 160000,<literal-renderer-commit>,.private/glaze`; ordinary
`git add .private/glaze` is not a valid substitute.

- [ ] **Step 6: Implement generated-only projection, operation reification, and replay proof**

The existing materialization port/result stays unchanged. The bound wrapper may hydrate a returned
parsed snapshot transiently to compute exact generated root/subtree proof, but it must dispose that
workspace and never expose a live graph/workspace.

- [ ] **Step 7: Execute every server mutation, verify, and commit exact private paths**

```bash
pnpm --dir .private/glaze-server install --offline --frozen-lockfile
pnpm --filter server test -- \
  __tests__/features/frontier-layout
pnpm --filter server check-types
pnpm --filter server build
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server update-index --cacheinfo \
  160000,<literal-renderer-commit>,.private/glaze
sub_git .private/glaze-server add \
  packages/renderer \
  apps/server/package.json \
  pnpm-workspace.yaml \
  pnpm-lock.yaml \
  README.md \
  apps/server/src/features/frontier-layout \
  apps/server/__tests__/features/frontier-layout
sub_git .private/glaze-server diff --cached --submodule=short -- .private/glaze
sub_git .private/glaze-server diff --cached --check
BUMP_SUBMODULE=1 sub_git .private/glaze-server commit -m "feat(frontier): prove generated layout replay"
```

---

### Task 3: Bind placement, replay resolved patches, and freeze render provenance

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/features/frontier-layout/domain/ports/candidate-placement-pipeline.port.ts`
- Create: `apps/server/src/features/frontier-layout/domain/ports/pre-solved-candidate-render.port.ts`
- Create: `apps/server/src/features/frontier-layout/adapters/outbound/workspace-candidate-placement.adapter.ts`
- Create: `apps/server/src/features/frontier-layout/application/resolvePlacedCandidateLayout.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/tier-a/structure.ts`
- Modify: `apps/server/src/features/frontier-layout/index.ts`
- Create/modify tests under `apps/server/__tests__/features/frontier-layout` and
  `apps/server/__tests__/features/frontier-qualification/domain/tier-a`

**Placement adapter:**

- Expose a frozen `bindingHash` over adapter version and the bound materialization identity.
- Call the existing `bindCandidatePlacement` once; that helper retains its two independent replays.
- Reparse cumulative operations, placement binding, authored snapshot, and every returned hash.
- Require compiler operations + generated geometry suffix + terminal placement suffix. No geometry
  operation may occur at or after the first placement operation.
- Validate root parenting by authorization kind. Top-level roots are page roots. Child-slot roots
  are direct children of the authorized parent in exact binding ordinal/terminal order; their
  non-null parent is valid.

**Resolved evidence:**

- Project the complete authored placement scene under the same bound environment and full-scene
  pass ceiling.
- Ignore returned patch order. Normalize by authored native-node order and require unique existing
  ids, complete finite transforms, bounds, and a real change.
- Apply normalized patches to a fresh decoded clone of the authored snapshot in application code.
  Build the resolved snapshot from that clone; never accept a port-returned resolved snapshot.
- Compare authored and resolved node order/id/type/name/parent/sibling/resource/every non-transform
  component exactly. Require an exact bijection between changed transforms and normalized patches.
- Reparse/round-trip/hash resolved state and construct `ResolvedLayoutEvidenceV1`. Mutating any
  patch or transform relation must invalidate the evidence hash or replay proof.
- Host-node transform changes are legal only here and never become candidate operations.

**Render port:**

- Request exact resolved snapshot/hash, authored base hash, resources/hash, root order, solution
  hash, resolved-evidence hash, strict `PreSolvedCandidateRenderPolicyV1`/`renderPolicyHash`, abort
  signal, and remaining deadline.
- Response repeats all commitments including `renderPolicyHash`, plus renderer binding/identity and
  canonical PNG bytes/hash.
- Validate PNG signature/IHDR/non-zero dimensions, response hashes, renderer binding, timeout, and
  cancellation. Hidden re-solve or replacement snapshot is a proof mismatch.
- Only define/test the port. Do not register a fake or current export skeleton as production.

- [ ] **Step 1: Write failing placement/resolved/render tests**

| Must assert | Mutation that must break it |
|---|---|
| top-level root is null-parent page root | accept missing/non-root top-level candidate |
| child-slot root is exact direct child at authorized terminal slot under none/horizontal/vertical layout | retain the old `parentId === null` rule or accept another parent/order |
| cumulative operations have one terminal placement suffix after geometry | append geometry after placement or accept interleaving |
| full-scene patch order normalizes to authored node order | trust reversed/random port order |
| duplicate/foreign/partial/non-finite/out-of-bounds/no-op patch refuses | remove each validation |
| fresh patch application exactly produces resolved snapshot/hash | trust a separately returned resolved snapshot |
| changed transforms and patches form a one-to-one mapping | add an unpatched transform change or unused patch |
| every topology and non-transform mutation refuses | mutate id/type/name/parent/order/layout/text/appearance/resource |
| derived host transforms never appear in candidate operations/binding | serialize resolved host patch as `updateComponent` |
| render request/response repeats every authored/resolved/solution/evidence commitment | omit or forge each hash independently |
| changing scale, viewport/crop/bounds, background, PNG output/color-space/alpha changes request and response policy hash | derive a renderer-local default or omit a policy member from hash |
| invalid PNG/timeout/cancel/throw/late success returns bounded typed pipeline failure | accept bytes, leak host message, or use late result |

- [ ] **Step 2: Run scoped tests and confirm missing adapters fail**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-layout \
  __tests__/features/frontier-qualification/domain/tier-a/runner.test.ts
```

- [ ] **Step 3: Implement placement wrapper, authorization-aware integrity, resolved replay, and render port**

Keep `checkProtectedNodes` operation-only. Add a separately named resolved-projection closure; do
not reinterpret derived host geometry as authored mutation.

- [ ] **Step 4: Execute every named mutation, record the failing assertion, revert, and return green**

- [ ] **Step 5: Verify and commit exact private paths**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-layout \
  __tests__/features/frontier-qualification/domain/tier-a
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-layout \
  apps/server/src/features/frontier-qualification/domain/tier-a/structure.ts \
  apps/server/__tests__/features/frontier-layout \
  apps/server/__tests__/features/frontier-qualification/domain/tier-a
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): bind resolved layout evidence"
```

---

### Task 4: Open authored/resolved qualification and build honest prepublication evidence

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/features/frontier-layout/domain/ports/prepublication-evidence-builder.port.ts`
- Create: `apps/server/src/features/frontier-layout/adapters/outbound/prepublication-qualification-evidence.adapter.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/evidence.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/evidenceResolution.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/scene.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/evaluateCandidateGates.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/tier-a/runner.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/tier-a/{structure,placement,provenance,editability}.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/tier-b/{context,runner}.ts`
- Modify: `apps/server/src/features/frontier-qualification/application/qualify-candidate-for-commit.ts`
- Modify: `apps/server/src/features/frontier-layout/index.ts`
- Modify: `apps/server/__tests__/features/frontier-qualification/_evidenceGraph.ts`
- Create/modify tests under `apps/server/__tests__/features/frontier-layout` and
  `apps/server/__tests__/features/frontier-qualification`

**Dual-scene evidence:**

- Rename the commit evidence field to `authoredSnapshot`; no ambiguous `snapshot`, `scene.graph`,
  or `graph` represents both roles.
- Add a discriminated `PrepublicationQualificationEvidenceV1` carrying authored snapshot,
  `ResolvedLayoutEvidenceV1`, resources, canonical render commitments, pending manifest/seed, and no
  terminal qualification result.
- `openQualifiedScene` returns `{ authored, resolved, resolvedProjectionCloses, dispose }`. For
  prepublication it independently verifies layout evidence and hydrates both snapshots. For the
  unchanged commit artifact path, its already-terminal qualified snapshot is exposed through both
  named views without fabricating a resolved-layout artifact; commit checks stay strict.
- Dispose every distinct workspace exactly once on success or any thrown runner. Verify resource
  closure and canonical round trip for each view before detectors.
- Route A3/A4/A5/A6/A7/A8, placement/replay/source-map/protected/editability, and authored round trip
  to authored state. Route Tier B world geometry/clipping/background/density and A14 image-dominance
  area to resolved state. A11 verifies render provenance to resolved snapshot/evidence for
  prepublication and retains existing commit provenance.
- A9/A12 in prepublication skip only the predicate requiring gates already succeeded; manifest
  identity, fallbacks, source/repair/compiler/placement/materialization/render accounting still run.
  Commit phase runs the current complete A9/A12 logic.

**Evidence builder:**

- Parse/clone/freeze every factory context member before any async boundary, then compute
  `prepublicationContextHash`. Include it in the builder `bindingHash`.
- Recompute task/context/resource/template/ref digests and enforce principal tenant/workspace/owner
  and one run id. `nowIso`, expiry, ids, and templates are frozen factory values.
- Per call accept exact program, solved cumulative operations/source map, placement binding,
  authored snapshot, resolved evidence, resources, render policy/hash, render bytes/proof, and
  layout solution.
- Construct content-addressed in-memory refs and strict prepublication candidate/manifest seed.
  Operations, placement, authored/resolved layout, render, and all dynamic refs must describe the
  exact input values.
- Never choose copy risk, lineage, candidate ids, floor, or gate state; those are bound context.
  Never persist bytes or publish events.

- [ ] **Step 1: Write failing dual-scene, phase-routing, and evidence-builder tests**

| Must assert | Mutation that must break it |
|---|---|
| authored and resolved hydrate/round-trip independently and dispose exactly once | share ambiguous state, skip one hydration, or leak on runner throw |
| topology/non-transform/hash mismatch blocks before detectors | run Tier A/B before resolved closure |
| authored checks ignore derived host transform changes but catch operation/placement/protected mutation | feed resolved scene to A3-A8 |
| Tier B geometry, clipping, background, density, and image area use resolved transforms | feed authored zero/child-slot geometry |
| prepublication A9/A12 skip only prior-gate-success predicate | skip manifest identity/fallback/render/other terminal stages |
| commit phase preserves all previous qualification outcomes | apply prepublication relaxation to commit |
| report phase equals requested phase and Gate Repair accepts only prepublication | omit phase parse or return commit report |
| factory mutating any context member changes builder/context/pipeline binding | omit principal/run/task/context/auth/candidate/template/time/expiry/snapshot/resource member |
| refs share exact tenant/workspace/owner/run and digest | accept foreign/stale/mismatched reference |
| dynamic evidence correlates exact operations/source map/placement/authored/resolved/render | substitute unsolved, pre-placement, stale, or forged value |
| render evidence carries the exact factory-approved `renderPolicyHash` | change scale/viewport/background/output without changing evidence and pipeline bindings |
| seed remains `not-evaluated` with no qualification or human floor | fabricate a passing result to satisfy A9/A12 |
| caller mutation after factory/call cannot alter evidence or hashes | retain caller-owned array/object/bytes |

- [ ] **Step 2: Run scoped tests and confirm dual-view/builder symbols fail**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-layout \
  __tests__/features/frontier-qualification
```

- [ ] **Step 3: Implement evidence builder, dual scenes, exact gate routing, and phase evaluator**

`evaluateCandidateGates` remains the only runner composition. It resolves Tier B registry before
hydration, opens one dual-view bundle, runs Tier A/Tier B once, returns the requested parsed phase,
and disposes in `finally`.

- [ ] **Step 4: Execute every named mutation, record the failing assertion, revert, and return green**

- [ ] **Step 5: Verify and commit exact private paths**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-layout \
  __tests__/features/frontier-qualification
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-layout \
  apps/server/src/features/frontier-qualification \
  apps/server/__tests__/features/frontier-layout \
  apps/server/__tests__/features/frontier-qualification
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): qualify authored and resolved scenes"
```

The exact add must still exclude inherited `apps/server/.private/`; inspect staged names before
commit because the broad feature directory contains the ignored-looking nested path in this
worktree. If exact staging cannot exclude it safely, enumerate changed files rather than adding the
directory.

---

### Task 5: Compose one monotonic gate pipeline and prove both placement modes

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/features/frontier-layout/adapters/outbound/layout-candidate-gate-pipeline.adapter.ts`
- Modify: `apps/server/src/features/frontier-layout/index.ts`
- Modify: `apps/server/src/features/frontier-realization/index.ts`
- Create: `apps/server/__tests__/features/frontier-layout/layout-candidate-gate-pipeline.adapter.test.ts`
- Create: `apps/server/__tests__/features/frontier-layout/layout-candidate-gate-pipeline.integration.test.ts`
- Create: `apps/server/__tests__/features/frontier-layout/invariants/layout-candidate-gate-pipeline.invariants.test.ts`
- Modify: affected Gate Repair integration/composition tests only when required by the new
  prepublication phase contract

**Factory and binding:**

- `createLayoutCandidateGatePipelineAdapter(context, dependencies)` parses/clones/freezes context,
  verifies every dependency binding once, and derives one `bindingHash` from layout-policy,
  placement, render-port binding, strict `renderPolicyHash`, evidence-builder/context, stage
  ceilings, and
  `PrepublicationGateEvaluatorBindingV1`.
- The binding body contains a pipeline composition version and exact dependency field names. It
  does not include `GateRepairPolicy` and is supplied to that policy externally.
- The factory remains an explicit export. Do not register it in Nest/module composition without a
  real `PreSolvedCandidateRenderPort`.

**Per-evaluation order:**

1. parse/snapshot `program`, `compilation`, and positive safe-integer deadline;
2. solve/replay generated-only geometry;
3. bind placement and reparse authored state;
4. resolve full-scene layout through independent normalized-patch application;
5. render exact resolved geometry;
6. build exact prepublication evidence;
7. call `evaluateCandidateGates(evidence, 'prepublication')` exactly once;
8. parse/freeze/return the exact prepublication report.

Snapshot one monotonic start. Before each stage compute floor(remaining), refuse zero, and race each
async port with `min(remaining, stageCeiling)`. Clear timers and ignore late results from existing
non-cooperative materialization, placement, and qualification calls; their internal disposal still
runs. Abort only the pre-solved render call, whose port explicitly accepts `AbortSignal`.
Synchronous projection/evidence work is bounded by parsed node/patch/pass limits and checks the
monotonic deadline immediately before and after execution. Never begin the next stage after expiry.
No catch substitutes a partial/stale result.

The factory creates stage-specific guarded dependency wrappers/checkpoints and passes those into
`solveCandidateLayout` and the later applications. Initial materialization, generated projection,
and solved replay use three distinct ceiling keys. A guard races the materializer call, checks the
clock after an on-time result, and only then permits projection; it repeats the checkpoint before
solved replay. Thus a late/expired materialization can never fall through into sync projection, and
an expired projection can never start replay.

- [ ] **Step 1: Write failing composition, deadline, mutation, and offline-integration tests**

| Must assert | Mutation that must break it |
|---|---|
| exact eight-stage order and one evaluator call | reorder/skip/duplicate any stage |
| initial and repaired Gate Repair calls use the same pipeline instance/binding | construct a second adapter or change binding between calls |
| binding changes for every policy/adapter/render-policy/context/ceiling/evaluator member | omit or rename one member |
| binding construction has no Gate Repair policy cycle | add `GateRepairPolicy` to pipeline body |
| exhausted deadline prevents next stage; each stage gets only remaining bounded time; sync stages check before/after | reset budget, round up, or pass original deadline to every stage |
| initial materialization, generated projection, and solved replay have distinct guarded checkpoints | hide all three inside one opaque solve deadline or start projection/replay after expiry |
| throw/invalid/late at every stage and render cancellation map to one exact bounded reason | claim/attempt unsupported local abort, leak raw error/content/PNG/stack, or return gate finding |
| report is the exact parsed shared-evaluator result with phase prepublication | synthesize report, alter findings, or accept commit phase |
| real compiler/materializer/projection/placement/evidence/evaluator compose offline | fake any available production stage |
| strict fake renderer verifies all commitments and is the only fake | use current rasterizer/export skeleton or ignore one proof field |
| render policy hash is identical across pipeline binding, request, response, and evidence | mutate scale/viewport/background/output or substitute a renderer default |
| top-level and child-slot under no-layout/horizontal/vertical reach gates with correct authored/resolved geometry | use one snapshot for both or reject legal child parent |
| bypassing solver lets compiler zeros reach placement and fails | call binder with original compilation |
| host reflow never appears in cumulative candidate operations | serialize resolved host patch |
| complete Gate Repair suite preserves one-round authority/trace semantics | change targeting, budget, retry, or finding projection |

- [ ] **Step 2: Run the focused tests and confirm missing pipeline factory fails**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-layout/layout-candidate-gate-pipeline.adapter.test.ts \
  __tests__/features/frontier-layout/layout-candidate-gate-pipeline.integration.test.ts \
  __tests__/features/frontier-layout/invariants/layout-candidate-gate-pipeline.invariants.test.ts \
  __tests__/features/frontier-realization/realizeDesignProgramWithGateRepair.test.ts
```

- [ ] **Step 3: Implement the bound factory, monotonic deadline helper, and exports**

Keep stage functions small and named. Parse every returned port value before use; the type checker
is not a trust boundary.

- [ ] **Step 4: Execute every named mutation, record the failing assertion, revert, and return green**

- [ ] **Step 5: Run slice, regression, type, and lint verification**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-layout \
  __tests__/contracts/frontier-qualification \
  __tests__/features/frontier-layout \
  __tests__/features/frontier-qualification \
  __tests__/features/frontier-realization
pnpm --filter server check-types
pnpm --filter server lint
```

- [ ] **Step 6: Commit exact private paths**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-layout/adapters/outbound/layout-candidate-gate-pipeline.adapter.ts \
  apps/server/src/features/frontier-layout/index.ts \
  apps/server/src/features/frontier-realization/index.ts \
  apps/server/__tests__/features/frontier-layout/layout-candidate-gate-pipeline.adapter.test.ts \
  apps/server/__tests__/features/frontier-layout/layout-candidate-gate-pipeline.integration.test.ts \
  apps/server/__tests__/features/frontier-layout/invariants/layout-candidate-gate-pipeline.invariants.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): compose deterministic gate pipeline"
```

---

## Final whole-slice verification

- [ ] Run the complete affected renderer package:

```bash
pnpm --filter @repo/renderer test
pnpm --filter @repo/renderer check-types
pnpm --filter @repo/renderer lint
```

- [ ] Run the complete server package outside the restricted sandbox if worker/process networking
  requires it:

```bash
pnpm --filter server test
pnpm --filter server check-types
pnpm --filter server build
pnpm --filter server lint
```

- [ ] Confirm git state and dependency closure:

```bash
git status --short --untracked-files=all
source scripts/sub-git.sh
sub_git .private/glaze-server status --short --untracked-files=all
sub_git .private/glaze-server diff --check
sub_git .private/glaze-server ls-files -s .private/glaze packages/renderer
```

Expected private dirt is only the inherited `apps/server/.private/` path. Expected superproject dirt
may include the intentionally unstaged `.private/glaze-ai` and `.private/glaze-server` pointers.
The private `.private/glaze` gitlink must name the committed outer renderer revision.

- [ ] Ask a fresh reviewer to inspect the exact renderer commit range and exact private-server
  commit range against the approved design and this plan. Resolve every finding with a bounded
  implementer → spec review → quality review loop (maximum five fix rounds per task).

- [ ] Record final scoped/full commands, executed file/test counts, skipped live tests, exact commit
  ids, expected dirt, reviewer verdicts, and mutation evidence in
  `.superpowers/sdd/2026-08-08-layout-solver/progress.md`.

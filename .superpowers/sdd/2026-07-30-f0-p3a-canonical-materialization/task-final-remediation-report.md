# P3A final-audit remediation report

## Status and implementation commits

- Status: DONE
- Outer workspace implementation: `7c6d541965906abd967f5dbcf4ca938b64ea3621`
  (`fix(workspace): close candidate patch authority gaps`)
- `.private/crystal-server` implementation: `06082516a3d844bb96443e01b5414601545700de`
  (`fix(frontier-run): bind artifacts to active branch context`)
- Outer implementation base: `6898ad314d628dc51e77af56c3691cff353e457c`
- Server implementation base: `df821cebf8bf29540edffc2533c260093a859fc9`
- `progress.md` was not edited.
- The server submodule worktree is clean. Its outer gitlink update is deliberately left unstaged.

Only the four Important blockers named in the final-audit brief were changed. No F1 source-map
codec/lineage, `candidate-place`, HTTP surface, or P3b behavior was added.

## RED/GREEN evidence

Implementation followed focused test-first slices. The meaningful RED observations were:

1. The source-map identity suite initially failed because `candidateSourceMap.ts` did not exist.
   After the canonical projection helper was added, its 3/3 identity tests passed.
2. The authority parser accepted the old arbitrary `sha256:p` fixture. The lowercase full-digest
   regression failed first, then the authority suite passed 29/29 after strict digest parsing.
3. The source-map identity enforcement and caller-map mutation regressions both failed before the
   executor snapshotted and hashed the map on each validation pass. After the fix, the combined
   enforcement/precondition slice passed 51/51.
4. The table for the five global variable-namespace operations failed all five rows under patch
   before the cheap-pass ban was added. The completed authority suite passed 29/29, including the
   create-mode counterexample; the mutable-target suite separately proves node-level
   `applyVariable` remains legal.
5. The new mutable-target suite initially had 6 expected failures and one existing-compatible
   pass while full-pass validation still required batch-created targets. After the shared resolver
   and lazy graph hydration were added it passed 7/7; the final pre-existing remove/insert
   synchronization regression brought the suite to 8/8.
6. The server stale-attachment slice initially produced 6 expected failures; the exact duplicate
   after advance already passed and pinned the intentional recovery exception. With the shared
   domain assertion used by both reducer and use case, the two focused files passed 71/71.

Fresh post-format focused verification also passed the complete workspace candidate slice at
18/18 files and 166/166 tests, and the server reducer/record-artifacts slice at 2/2 files and
71/71 tests. The later full runs below subsume both slices.

## Blocker 1 — real graph-backed mutable patch targets

`applyCandidateOperations.ts` now uses one full-pass `resolveTargetNode` path for every requested
node-targeting operation:

- a node created earlier in the batch resolves from `createdNodes`;
- only parsed `candidate-patch` authority may fall through to the live graph, and only for ids in
  `mutableBaseNodeIds`;
- create mode, missing mutable ids, frozen/protected/undeclared ids, and incompatible node types
  still fail with typed diagnostics;
- `updateComponent`, all collection item operations, all text operations, and node-level
  `applyVariable` use the same resolver.

The first graph resolution lazily seeds validation state from the real node type, current
fills/strokes/effects reference ids, and children-layout presence. Duplicate existing reference ids
are rejected rather than normalized. Insert/update/remove collection operations maintain that same
state, and a children component update refreshes the layout bit. Execution remains the single
existing `executePlan` interpreter.

The focused suite proves a real mutable rect is updated in both the isolated dry pass and target
commit, then checks the final graph. It separately proves pre-existing collection update plus
remove/insert state, graph-backed text with `setTextContent` followed by paragraph work,
graph-backed node-level immutable-variable binding, missing mutable-id refusal, create-mode graph
refusal, and duplicate-reference rejection.

The brief's collection-replacement sentence was adjudicated exactly as scoped: the closed
`CandidateComponentPatch` codec does not admit replacing `fills`, `strokes`, or `effects`, so it was
not expanded. Existing collection operations provide the required validation-state synchronization;
`updateComponent` synchronizes `children`, the only relevant replaceable collection-like component.

## Blocker 2 — one enforced canonical F0 source-map identity

The new workspace-internal `candidateSourceMap.ts` defines exactly the F0-consumed projection:

```text
ReadonlyMap<string, readonly string[]>
  -> { schemaVersion: 1, entries: [{ sourceNodeId, nativeNodeIds }] }
  -> @repo/shared/hashCanonicalJsonValue
```

Both entry order and native-id order are sorted before hashing. Duplicate native ids remain in the
projection and therefore remain visible to identity and set-exact precondition validation. The
authority parser now requires lowercase `sha256:` plus exactly 64 hexadecimal digits.

At the start of each patch validation pass the caller-owned map is copied into one deeply immutable
projection. Exact parent hash equality is checked before patch preconditions, and every source-map
precondition reads that same projection rather than returning to the caller's mutable map. An
omitted map is the canonical empty projection. The second pass therefore observes a mutation made
at `beforeTargetCommit`, rejects it, and performs no target commit.

Tests prove ordering stability, changed-mapping identity, duplicate visibility, malformed digest
rejection, map/hash mismatch rejection, and the between-pass mutation/no-commit case. This is
explicitly the F0 consumed mapping identity; durable full `DesignProgramSourceMapV1` artifact and
lineage binding remain F1 work.

## Blocker 3 — fail closed for patch variable-namespace authoring

The cheap envelope authority pass rejects exactly these global operation kinds under
`candidate-patch`:

- `createVariableSet`
- `setVariable`
- `createVariableCollection`
- `addVariableMode`
- `setActiveVariableMode`

The indexed table uses deliberately invalid bodies to prove rejection happens as an
operation-indexed `authority-violation` before body execution. Candidate-create retains all five
kinds. Node-level `applyVariable` is not part of the global ban and is proven against a real
graph-backed mutable node with an immutable variable resource.

## Blocker 4 — bind new branch attachments to active projection context

The server domain exports one `assertBranchAcceptsNewArtifactAttachment` assertion and both the
reducer and record-artifacts use case call it for a new attachment. It requires:

- the existing recordable non-terminal branch state;
- branch epoch equal to the active projection epoch;
- branch context ref canonically equal to the active context ref;
- branch manifest hash equal to the active projection manifest.

Reducer replay checks the assertion before every `branch-artifacts-recorded` event. The use case
first performs canonical merge/conflict validation, identifies genuinely new refs, preserves the
zero-new-ref response-loss return, and only then checks active binding before append. No event
schema fields or second binding representation were added.

Reducer and application regressions prove that a new ref after `context-epoch-advanced`, a stale
context ref, and a stale manifest are rejected without append or attachment. The exact duplicate
after an advance still returns the current projection as a deliberate no-op recovery exception.

## Changed files

Outer workspace implementation:

- `packages/workspace/src/operations/candidate/applyCandidateOperations.ts`
- `packages/workspace/src/operations/candidate/candidateAuthority.ts`
- `packages/workspace/src/operations/candidate/candidateSourceMap.ts`
- `packages/workspace/src/operations/candidate/patchPreconditions.ts`
- `packages/workspace/__tests__/operations/candidate/candidateAuthority.test.ts`
- `packages/workspace/__tests__/operations/candidate/candidateAuthorityEnforcement.test.ts`
- `packages/workspace/__tests__/operations/candidate/candidatePatchMutableTargets.test.ts`
- `packages/workspace/__tests__/operations/candidate/candidatePatchPlacement.test.ts`
- `packages/workspace/__tests__/operations/candidate/candidateSourceMap.test.ts`
- `packages/workspace/__tests__/operations/candidate/patchPreconditions.test.ts`

Server submodule implementation:

- `apps/server/src/features/frontier-run/domain/reduce.ts`
- `apps/server/src/features/frontier-run/application/record-branch-artifacts.usecase.ts`
- `apps/server/__tests__/features/frontier-run/domain/materialization-events.test.ts`
- `apps/server/__tests__/features/frontier-run/application/record-branch-artifacts.usecase.test.ts`

## Load-bearing assessment

The pre-implementation RED transitions act as direct load-bearing checks for each new guard:

| Guarantee removed or absent | Discriminating failure |
|---|---|
| canonical source-map helper/identity | source-map module/identity tests fail |
| full lowercase digest parser | arbitrary `sha256:p` parser regression passes when it must reject |
| per-pass immutable source-map snapshot | between-pass caller mutation reaches the target pass instead of refusing with no commit |
| graph-backed mutable resolver | real rect, collection, text, and node-variable patch rows reject legal mutable targets |
| collection hydration/synchronization | pre-existing update/remove and duplicate-reference rows accept or resolve the wrong state |
| five-kind cheap-pass namespace ban | all five invalid-body rows proceed beyond authority validation |
| server active-binding assertion | stale epoch/context/manifest events append or reduce successfully |
| duplicate recovery ordering | an exact response-loss retry after advance becomes an illegal late-event failure |

No synthetic post-GREEN production mutants were retained. The failures above occurred against the
actual pre-fix code path and are paired with focused counterexamples (create mode, node-level
binding, and duplicate-after-advance), so they distinguish the intended boundary from a broader
blanket rejection.

## Final verification

All final checks were run after both implementation commits existed:

- `pnpm --filter @repo/workspace test` — 43/43 files passed; 380 passed, 1 skipped; zero type
  errors.
- `pnpm --filter @repo/workspace check-types` — passed.
- `pnpm --filter @repo/workspace lint` — passed with zero warnings.
- `pnpm --filter @repo/shared test` — 9/9 files, 62/62 tests passed.
- `pnpm --filter @repo/shared check-types` — passed.
- `pnpm --filter @repo/shared lint` — passed with zero warnings.
- `pnpm server:test` outside the sandbox — 81/81 files, 580/580 tests passed; zero type errors.
- `pnpm server:check-types` — passed.
- `pnpm server:lint` — passed with zero warnings.
- `git diff --check 6898ad314d628dc51e77af56c3691cff353e457c..HEAD` — passed with no
  output.
- committed server implementation range diff-check from
  `df821cebf8bf29540edffc2533c260093a859fc9..HEAD` — passed with no output.

The first sandboxed full server run reached 578/580 and failed only the two established local
Chromium cases because macOS denied `MachPortRendezvousServer` (`Permission denied (1100)`). The
identical unrestricted rerun passed all 580 tests, including both Chromium cases.

## Concerns and handoff

- No unresolved implementation or verification concern remains inside the four-blocker scope.
- The source-map identity is intentionally the F0 consumed projection, not the future durable F1
  source-map artifact/lineage contract.
- The closed component-patch codec intentionally remains closed to fills/strokes/effects
  replacement; this remediation relies on the existing item operations and children update path as
  required by the brief.
- The expected outer status after the report commit is only an unstaged `.private/crystal-server`
  gitlink change. The submodule itself is clean.

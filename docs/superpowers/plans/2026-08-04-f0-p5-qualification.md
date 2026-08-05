# F0 P5 Qualification Substrate — Execution Plan

**Design:** `docs/superpowers/specs/2026-08-04-f0-p5-qualification-design.md` (accepted 2026-08-05)

**Ledger:** `.superpowers/sdd/2026-08-04-f0-p5-qualification/progress.md`

**Repository:** implementation lives in `.private/glaze-server` (reached through the `apps/server`
symlink). The parent worktree receives only the submodule pointer, these evidence documents, and
any architecture allow-list edit the design requires.

---

## Working rules for every task

1. **RED first, and causally.** Write the failing test before the production file exists, and record
   *why* it fails in the ledger. "Module not found" is a legitimate first red only when the test
   also asserts behavior that will still fail once the module is a stub.
2. **GREEN minimally.** Implement exactly what the red test demands. No speculative branch, no
   parameter nobody asked for. Structure stays generic (registry-driven, table-driven); behavior
   stays minimal.
3. **Verify the whole package, not the file.** After green:
   `pnpm --filter server test`, `pnpm --filter server check-types`,
   `pnpm --filter server lint -- --max-warnings 0`.
4. **Commit scoped, inside the private repo.**
   `source scripts/sub-git.sh` then `sub_git .private/glaze-server add <exact paths>`,
   inspect `--cached --name-status` and `--cached --check`, then commit.
5. **Then the parent pointer, atomically with the ledger.** Stage only
   `.private/glaze-server` plus the P5 evidence documents, and commit with
   `BUMP_SUBMODULE=1`.
6. **Never stage** `.private/glaze-ai` or any path in the preserved Task 10 / EXT-2 working set.
   Every `git add` names exact paths; no `-A`, no `-u`, no `.`. Never `git reset --hard`, never a
   broad checkout or revert.
7. **No GUI automation.** CLI, in-process Fastify injection, and headless runners only.

Disk headroom is checked with `df -h /System/Volumes/Data` before any task that builds. Do not start
a build below ~2 GiB free.

---

## Task 1 — Strict contracts and canonical hashes

**Files (new):** `apps/server/src/contracts/frontier-qualification/{index,discipline-policy,finding,qualification-result,readiness-decision,decision-manifest,requirement,calibration}.ts`

**Red:** `__tests__/contracts/frontier-qualification/*.test.ts` asserting, per contract: unknown keys
rejected, oversized arrays/strings rejected, non-finite numbers rejected, malformed
`sha256:<64 hex>` digests rejected, deep-frozen output, and — for `DesignDisciplinePolicyV1` — that a
policy claiming a `policyHash` other than
`hashCanonicalJsonValue(policy_without_hash)` is rejected.

**Green:** the eight modules from design §5. Bounded cloning reuses the same
`cloneCanonicalJson`-based helper shape P4c's `parseCandidateCommitArtifactView` uses; digests reuse
`ArtifactDigestSchema` from `contracts/frontier-run/artifact-ref`. `QualificationFindingV1.message`
carries the refinement forbidding an embedded `sha256:` digest or artifact id (design §11.3).

**Done when:** every contract round-trips a valid fixture and rejects each malformation with a
distinct assertion.

---

## Task 2 — Derived-state validator

**Files (new):** `apps/server/src/features/frontier-qualification/domain/derived-state.ts`,
`.../frontier-qualification.errors.ts`

**Red:** `__tests__/features/frontier-qualification/domain/derived-state.test.ts` plus
`.../invariants/derived-state.invariants.test.ts`. The unit file walks design §6.1/§6.2/§6.3 row by
row, including every contradictory `ProfessionalReadinessDecisionV1` combination. The invariant file
asserts, with `@fast-check/vitest` `it.prop`, that the validator is **total** over the generated
contract space (never throws an unexpected error type) and that recompute-then-compare is
idempotent.

**Green:** the three recompute functions plus `AppError` subclasses
(`QualificationDerivedStateMismatchError`, `QualificationDetectorUnavailableError`,
`QualificationContractInvalidError`, `AttestationPrincipalMismatchError`,
`AttestationFreshnessError`, `QualificationFloorUnavailableError`).

**Done when:** the §6.3 table is covered exhaustively and a transported boolean disagreeing with the
recomputed one throws.

---

## Task 3 — Calibration authority

**Files (new):** `.../domain/calibration/{clopperPearson,certificate,registry}.ts`

**Red:** `__tests__/.../domain/calibration/clopperPearson.test.ts` asserting the closed-form identity
`x = 0 ⇒ p_u = 1 − alpha^(1/n)` across a table of `(n, alpha)` to `1e-12`, `x = n ⇒ 1`, and
out-of-range rejection; `.../invariants/clopperPearson.invariants.test.ts` asserting monotonicity in
`x` (non-decreasing) and in `n` (non-increasing) and `p_u ∈ [x/n, 1]`; `certificate.test.ts`
asserting a `sampled-clopper-pearson` certificate whose claimed `oneSidedUpperBound` differs from
the recomputed one is rejected, and that `deductive-exact` satisfies any non-negative policy bound
while `observedFalsePositives > 0` does not.

**Green:** log-space binomial CDF with a Lanczos log-gamma, 200-step bisection,
`certificateSatisfies`, the `TierBDetectorEntry` type, and `effectiveAction` (design §8.1).

**Done when:** the bound is deterministic, dependency-free, and the identities above hold.

---

## Task 4 — Evidence resolution

**Files (new):** `.../adapters/outbound/artifact-graph-reader.adapter.ts`,
`.../domain/evidence.ts` (the resolved, deep-frozen `QualificationEvidence` shape)

**Red:** `__tests__/.../adapters/outbound/artifact-graph-reader.adapter.test.ts` asserting: an
artifact whose bytes do not hash to `ref.sha256` is rejected; a ref whose
tenant/workspace/owner/run differs from the principal's is rejected; a ref whose `byteLength`
exceeds its bound is rejected **before** the read; every artifact is parsed with its strict contract;
the resolved value is deep-frozen; the candidate's `lineage`/`disciplinePolicyHash` disagreeing with
the authoritative `taskRef`/`contextRef` is rejected.

**Green:** resolution from `(candidateRef, taskRef, contextRef, reader)` to the full evidence graph
— candidate view, task, context + discipline policy, operations artifact, placement binding, source
map, native snapshot, resource bundle, decision manifest, canonical render bytes — re-verifying
SHA-256 itself and parsing each strictly. Per-kind byte limits mirror P4c's
`DEFAULT_RESOLVE_ACCEPTED_CANDIDATE_GRAPH_LIMITS`.

**Done when:** P5 depends on no object P4c parsed, and every read is bounded and hash-verified.

---

## Task 5 — Tier A runner

**Files (new):** `.../domain/tier-a/{index,a01-schema,…,a14-flattened,runner}.ts`

**Red:** one adversarial test per invariant A1–A14 (design §7) constructing evidence that violates
exactly that invariant and asserting exactly that finding code, plus a totality test proving a
three-violation candidate reports three findings rather than the first.

**Green:** the invariant modules and the total runner. A8 hydrates through the **existing** shared
path (`createCandidateImmutableResourceContext` → `createWorkspaceFromNativeSnapshot` →
`hashCandidateRootSubtree`) and disposes in `finally`. A13 rejects a non-null `sourceRepairRef`.

**Also:** an architecture guard test asserting P5 defines no local snapshot or candidate-operation
parser and imports only the shared `@repo/workspace` / `@repo/engine/serialization` entry points.

**Done when:** every §17.1 row is either implemented or carries its design-§12 bounded-authority
note, and the runner never short-circuits.

---

## Task 6 — Tier B primitives, detectors, and fixture corpora

**Files (new):** `.../domain/{geometry,color}.ts`, `.../domain/tier-b/**`,
`__tests__/.../fixtures/tier-b/**`

**Red:** `color.test.ts` pinning WCAG's worked values (black-on-white `21:1`, `#767676`-on-white
`≥ 4.5:1`, `#777777`-on-white `< 4.5:1`) and the `0.04045` threshold; `geometry.test.ts` pinning
world-box and clip-chain derivation; one test per detector asserting its finding **and** its
not-applicable boundary; a registry test asserting an unknown `checkId@detectorVersion` is rejected
and a `block` check without calibration is demoted to a `major` diagnostic that still runs.

**Green:** the 17 detectors of design §8.4, each registered with its applicability predicate and its
certificate (or `null`). Each of the 13 blocking detectors gets a committed adversarial fixture
corpus whose canonical hash matches its `deductive-exact` certificate, replayed by a conformance
test asserting zero false positives on the applicability boundary.

**Done when:** the blocking subset is non-vacuous, the four uncalibrated detectors are demoted by
the registry rather than by a special case, and every counting rule is scoped to the
candidate-created subtree.

---

## Task 7 — `human-attested` floor

**Files (new):** `.../domain/floor/humanAttestedFloor.ts`

**Red:** one test per rejection in design §9 — `not-evaluated`, `calibrated-proxy`, `not-ready`,
decision-hash mismatch, candidate-id mismatch, candidate-ref mismatch, canonical-render-hash
mismatch, `readyDefinitionVersion` outside the allow-list, `decision: 'repair'`, each of the three
principal-equality legs, and each of the five §9.5 timing rules independently.

**Green:** the verifier, the frozen `READY_DEFINITION_VERSIONS` allow-list, and the
`MAX_ATTESTATION_AGE_MS` / `MAX_CLOCK_SKEW_MS` constants.

**Done when:** every §9 rule has its own failing-input test and its own error code.

---

## Task 8 — Orchestration, port widening, adapter, and wiring

**Files (new):** `.../application/qualify-candidate-for-commit.ts`,
`.../adapters/outbound/candidate-qualification-authority.adapter.ts`,
`.../frontier-qualification.module.ts`
**Files (edited):** `frontier-run/domain/ports/candidate-qualification-authority.port.ts` (add
`taskRef`, `contextRef`, widen the result per design §4),
`frontier-run/application/resolve-accepted-candidate-graph.ts` (pass the two refs),
`frontier-run/frontier-run.module.ts` (register the real authority), `main` composition

**Red:** a module test asserting the production container resolves a **real** qualification authority
and that `createUnavailableCandidateQualificationAuthority` is absent from production composition;
an orchestration test asserting design §10's stage order — specifically that a candidate whose
transported booleans agree with themselves but whose artifacts violate Tier A is still rejected.

**Green:** the orchestration entry point, the adapter implementing the widened port, module
registration, and the P4c call-site update.

**Also:** an end-to-end test driving P4c's accept path against the production adapter with a real
candidate graph, proving a capability is issued only when Tier A, Tier B, and the floor all pass.

**Done when:** P4c's existing suites are green with the widened port and the production composition
fails closed only for P6/auth, never for P5.

---

## Task 9 — Review, full verification, evidence

1. Review the exact P5 implementation range in `.private/glaze-server`
   (`git diff <base>..HEAD`), repair every finding.
2. `pnpm --filter server test` (full), `check-types`, `lint -- --max-warnings 0`, production build,
   OpenAPI export.
3. `pnpm --filter @repo/workspace test` and `pnpm --filter @repo/engine test` — P5 consumes both.
4. Root architecture guards.
5. `git diff --check` in both repositories.
6. Final scoped private commit, then the atomic parent pointer + ledger commit.
7. Mark P5 `IMPLEMENTED` in the ledger. **Not** `COMPLETE / CLEAN` — that transition belongs to P4c
   Task 7, which runs the conformance suite against this adapter.

---

## Out of scope for P5

- P6 copy-risk (its own design and plan);
- P4c Task 7 closeout;
- P1 priced provider path, P7 source repair, Task 10 / EXT-2 macOS gate;
- any change to the preserved Task 10 working set or `.private/glaze-ai`.

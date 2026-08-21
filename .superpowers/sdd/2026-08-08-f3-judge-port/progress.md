# SDD ledger — plan: docs/superpowers/plans/2026-08-08-f3-judge-port.md

BASE at start: dc651e71e (superproject). Server submodule work happens in .private/crystal-server.
NOTE: this plan edits apps/server, a symlink into the private submodule, so task commits land in
that submodule; BASE/HEAD for review packages are submodule revisions.

Task 1: dispatched (submodule BASE )
Pre-flight: amended own plan — Task 3 cast model/requestId `as never`; the rubric would call that a
defect and it was my sloppiness, not a spec requirement. FrozenJudgePolicyV1.measuredModel is now
`ModelId` and newRequestId returns `RequestId`. No question raised: amending my own plan text is not
the human decision the skill reserves for plan-vs-rubric conflicts.
Task 1: NEEDS_CONTEXT round 1 — implementer correctly refused an impossible types assertion in my
  plan (`toMatchTypeOf` is assignability; excess keys are ignored and `never` is assignable to all).
  Approved its narrowing rewrite via Extract<union, {kind}> + not.toHaveProperty. Plan defect, mine.
Task 1: minor (deferred): `structuredOutputMode` is required-nullable on JudgeComparisonOutcomeV1 but
  optional-absent on SourcePatchProposalV1 (frontier-source-repair). Two features now record "we were
  not told" two different ways. Ruling: required-nullable is right for a study record (a missing key
  is not auditable, an explicit null is); the SIBLING should move, which is out of this task scope.
  Final review to triage.
Task 1: review — spec ❌, quality not approved. 1 Critical (decorative KINDS array), 3 Important
  (union not exhaustive; untested judgement branch in judgeUsageOf; selective sibling comparison in
  the report), 3 Minor.
Task 1: plan amended (mine, again) — the four-member outcome union cannot express deadline-exceeded or
  provider-error, so the adapter would launder a transport failure into unusable-output, which the
  port header comment itself forbids. The sibling SOURCE_PATCH_FAILURE_REASONS is the worked-out
  answer. Adopting a reason discriminant derived by TOTAL Record from the ai feature error family, so
  a new error class fails to compile rather than defaulting. Not raised as a human decision: the plan
  contradicted itself, and the reviewer was right on the merits.
Task 1: minor (deferred): budget-exhausted carries a usage whose token fields can only be null. Kept
  for shape symmetry with SourceRepairUsageV1; documented rather than special-cased.
Task 1: fix round 1 dispatched (resume implementer).
Task 1: fix round 1/5 — 5 of 6 findings fixed; findings 1,3,4,5 + deferred comment done; union amended
  to three members with a six-reason discriminant; probe reported to fail in BOTH directions.
  Commit 777262d..b62d926. Scoped re-review dispatched.
Task 1: ruling — the TOTAL Record half of finding 2 is DEFERRED TO TASK 3, on the implementer's
  reasoning, which I accept: ai.errors.ts exports its four StructuredOutputError subclasses
  individually with nothing enumerating them, so a Record here would be keyed by a union this file
  hardcodes — finding 1's defect rebuilt one file over. Task 3 owns it, and its brief will add an
  exported enumeration to ai.errors.ts so the map is genuinely total (which hardens the source-repair
  sibling too).
Task 1: fix round 1/5 re-review — 5 of 5 addressed. Re-reviewer independently reproduced the probe in
  an isolated project against the same expect-type version: the toEqualTypeOf link fails in BOTH
  directions, so the report's table was accurate rather than one-directional. Dependency direction in
  the contract verified clean.
Task 1: minor (deferred) N1 — orphaned header JSDoc at port.ts:13-22 documents no declaration after
  the vocabulary moved out.
Task 1: minor (deferred) N2 — that block's opening sentence still credits the three kinds with
  separating "output cap" from "answered badly"; both are now kind: 'failed'.
Task 1: minor (deferred) N3 — comparison.ts:216 claims the adapter is where a divergence between the
  two reason lists "would first become visible". Nothing makes that visible; the judge adapter never
  reads SOURCE_PATCH_FAILURE_REASONS. An overclaiming comment, which this project treats as a defect
  because the next reader trusts it. Folded into Task 3's dispatch, which reads both files.
Task 1: minor (deferred) N4 — the JUDGE_FAILURE_REASONS test comment frames a semantic guarantee
  (denominator laundering) that nothing in that test verifies.
Task 1: complete (commits f5b0cfc..b62d926, 4 minors deferred to Task 3 / final review)
Task 2: DONE, commit b62d926..7c8e6a1 (verdictValidation + 8 tests). Implementer ran 4 mutations
  instead of the 2 the brief named, each breaking exactly one test, and explained why the fifth
  rejection cannot be mutated that way (removing the !parsed.success return makes parsed.data
  inaccessible, so the file does not compile). Task review dispatched.
Task 2: my brief's defect, sent to the reviewer unprejudged — the accept-case assertion is
  expect.objectContaining({ outcome: 'chose' }), which would pass on a mangled chosenSlotId. The
  implementer flagged it and left it because the brief specified it. That is the recurring defect class
  in my own plan text for the third time this plan.
Task 2: review — spec ✅, quality approved with 3 Important + 5 Minor. Reviewer proved Important 1
  empirically: it mangled the accept path's return and all 70 tests still passed, then restored the file
  byte-identically (shasum-verified) and re-ran green.
Task 2: Important 3 is PROGRAM-LEVEL and routed to Task 3, not to this fix loop — validation must be the
  mandatory gate before unblindVerdict, and a thrown blinding error must not be classifiable as
  provider-error. Through the throw the same §25.3 violation would corrupt the probe's denominator
  rather than mislabel one row. Plan amended.
Task 2: reviewer supplied an argument the report never made — the chose-only score checks are TOTAL
  because JudgeVerdictSchema's abstain arm is .strict() with no dimensionScores key. Sent back to be
  written INTO the code: without it a future reader could "fix" a nonexistent hole into dead code.
Task 2: fix round 1 dispatched (2 Important + 3 Minor; the fourth Minor is a report correction).
Task 2: fix round 1/5 — all 5 addressed, commit 7c8e6a1..b3c355d. The implementer verified its own fix
  by mutation in both directions: mangled accept path fails exactly the accept-case test, revert green,
  and it confirmed the pre-fix version passed that same mutation 70/70. It also ran a COMPILING mutation
  for not-a-verdict, correcting its own earlier overclaim with evidence rather than with a retraction.
Task 2: scoped re-review dispatched.
Task 2: fix round 1/5 re-review — 5 of 5 addressed. Order of checks in the Map rewrite verified
  preserved. Concern B ruled correct; concern A ruled a misdiagnosis (as const is erased at runtime, so
  it cannot re-open finding 1; the load-bearing part is `raw: unknown`, which must never be narrowed
  because it is a trust boundary over model output).
Task 2: NEW Important from the fix diff — the docblock describes the Task 3 gate in the PRESENT TENSE
  while the function has zero production callers, AND biasMeasures.ts:54-55 (classifyPair) already
  calls unblindVerdict ungated on committed code. The bypass is live, not prospective. Fix round 2
  dispatched for the comment; the bypass itself is routed to Task 3, whose brief now names it and asks
  for the type-level close rather than a patch.
Task 2: fix round 2/5 — 3 of 3 addressed, commit b3c355d..66a8a9f (comment-only). The implementer
  verified BOTH halves of the finding by grep before rewriting rather than taking my claim on trust,
  and reported a sharper version of it: the abstention pre-filter means only `chose` verdicts reach
  unblindVerdict today, so the live exposure is a thrown exception rather than a corrupted measure —
  the throw is standing in for the gate.
Task 2: complete (commits b62d926..66a8a9f, review clean after 2 rounds)
Task 2: drift note owned by Task 3 — the docblock now claims a GAP, so closing classifyPair makes two
  passages false and they must be deleted then. Accepted deliberately: a comment that sends a reader
  hunting for a gate is safer drift than one assuring them a gate exists.

=== LOOP SUSPENDED 2026-08-08 ===
Tasks 1 and 2 are complete and pushed. Tasks 3-5 are NOT abandoned but are suspended, deliberately:
the owner redirected the programme from research to PRODUCT ("to ma być produkt nie badanie, badania
już robiliśmy"), and then to a research phase before the product spec, because the industry has moved
since this plan's assumptions.
Task 4 (feasibility probe) is study apparatus and is unlikely to return in this form.
Task 3 (the bounded model call) and Task 5 (composition + measured identity) remain product-useful,
but their SHAPE depends on the agentic-loop research now starting — building them first would pin the
loop design before it is chosen.
Do not resume from here without re-reading the product spec that the research feeds.

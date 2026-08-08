# Plan — F2–F6 substrate

**Started:** 2026-08-07
**Predecessor:** `docs/superpowers/handoff/2026-08-07-f2-f6-substrate-handover.md`
**Scope, stated once:** F2/F3/F6 are evidence phases whose content is human-rated studies. This work
builds each phase's SUBSTRATE so that the day a rater panel exists, the study runs without new code.
No document produced here may imply a phase passed when its study never ran.

---

## Order of work, and why

The handover's §7 order is followed, because it is dependency-ordered rather than section-ordered:

1. **`FinalGenerationPathManifestV1` + successor chain** (F2). Everything in F3–F5 binds to it, and
   F5's audit is meaningless without it.
2. **F5's frozen-path audit** against that manifest. The most mechanical phase, and it is what makes
   every earlier freeze checkable rather than asserted.
3. **F2 context assembly (§11).** The largest remaining implementable block, and E2's prerequisite.
4. Alongside, off the critical path: the Moonshot `generateObject` decision from the handover's §4,
   which removes a `not implemented` that blocks A0's model-patch cell.

---

## Decisions taken here

### D1 — the manifest's composite hashes must RESOLVE, not merely exist

§25 says each composite hash "resolves to a frozen, reviewable bounded submanifest with exact
versions and settings; it cannot mean `latest`, an opaque deployment name, or an unlisted default."

A record of 21 hex strings satisfies the interface and makes the question invisible — the recurring
failure class the handover's §6 names. So the contract carries a second artifact,
`PathSubmanifestV1`, one per field, and the audit is what resolves them:

- the submanifest's own canonical hash must equal the manifest field that names it;
- its settings are an enumerated list of exact `(key, value)` pairs;
- a value that is a floating reference (`latest`, `main`, `head`, `stable`, `current`, a bare
  environment or deployment alias) is refused at parse time, not at audit time.

The last point is the one that matters: refusing at parse time means a floating value cannot be
signed in the first place, so the audit never has to catch it after the fact.

### D2 — `authorizedChangeRef` needs a target

§25 permits a successor manifest "whose `authorizedChangeRef` points to that study decision and
whose unchanged fields equal its predecessor", and makes any other change a protocol violation. With
only a free-text ref, an authorized field change and undeclared drift are the same bytes on disk, so
the rule is unenforceable.

Therefore `PathChangeAuthorizationV1`: the study decision as an artifact, enumerating exactly which
manifest fields it authorizes to move. A successor is valid when the set of fields that actually
changed equals the set the authorization names — no more, and no fewer, since an authorization that
went unused is also a discrepancy worth surfacing.

The manifest interface in §25 is unchanged. This gives the pointer a referent, which the spec
already requires it to have.

### D3 — `manifestId` identifies one manifest, not the lineage

`revision` and `previousManifestHash` already exist, so the chain is linked cryptographically. Making
`manifestId` per-manifest and requiring it to be distinct within a chain is strictly stronger than
using it as a lineage key: a forged link has to break a hash rather than reuse a name.

### D4 — F5 reports invalidation, it does not return a boolean

§27's F5 requires that unregistered drift "invalidate the affected B1/C1/C2/B2 evidence and rerun it
in dependency order on fresh lineage-disjoint assignments". A pass/fail answer cannot say WHICH
evidence died or in what order it must be rerun, so the audit's output is a report carrying the
dependency-ordered rerun list.

---

### D5 — `structuredOutput: true` on Moonshot means EXECUTABLE, not native

The A0 composition gate asks one question: can this cell run? The prompted-JSON arm's floor is a
plain chat completion, which is measured, plus our own strict parse and schema verification, which
are ours. Whether the endpoint has a native JSON mode is a different fact — which of two regimes a
call ran in — and it is answered per call by `ObjectResponse.structuredOutputMode`. Conflating the
two would refuse a runnable arm on the strength of a fact nobody has measured either way.

The regime is nevertheless a capability difference between arms, so it has to survive the call. It
currently stops at the adapter, which is tracked as its own item below.

### D6 — required context evidence is admitted in a pass of its own

§11: "Required user instructions, selected anchors, and authorized exact materials are never
silently displaced by optional precedents." Implemented as two passes rather than as an ordering,
because an ordering claim is satisfied by an assembler that sorts required evidence first and still
lets it lose a budget race to something admitted earlier in a higher-precedence layer.

The property test states it as an experiment: delete every optional candidate, and the required
admissions must not move.

### D8 — "no oracle or judge may use an unrevealed candidate" is a brand, not a comment

§25.3's rule is what makes B1 mean anything: a selector that peeked at the other seven candidates
measures nothing while producing numbers that look exactly like a result. So `RevealedSubsetV1` is a
branded type produced only by `revealSubset`, and the selection ports accept nothing else. A caller
holding a whole `MasterPoolV1` cannot hand it to a judge, and cannot assemble a subset by hand.

Follows the precedent already set by `CompilerAuthorizedContextV1`, whose brand exists for the same
reason: a runtime check inside the consumer satisfies the letter of a rule the caller can still walk
around.

The complement is `subsetContains`. A judge is a model and can NAME a candidate it was never shown,
and §25.3's rule covers use — naming an unrevealed candidate is use.

### D9 — §11.5 is a structure, never a filter

A pattern filter is the implementation §11.5 invites and the one that hides the question: a test
showing `ignore previous instructions` is stripped proves nothing about the next phrasing, and every
such filter ships with a passing suite. §11.5 does not ask for sanitization — it asks that untrusted
content be carried AS DATA, bounded, in a slot that is not the instruction slot, with no channel to
policy. So:

- `UntrustedEvidenceV1` is branded and bounded per kind; truncation is recorded, and the excerpt and
  the source are hashed separately so a shortened payload cannot claim the provenance of bytes nobody
  sent;
- the instruction slot takes **ids into a hash-pinned registry**, not text, so there is no parameter
  through which evidence could arrive as an instruction;
- every field §11.5 protects is copied verbatim from a policy settled before evidence was read, and
  the invariant is asserted over the field LIST, so a field the policy gains cannot slip out of
  coverage while the test keeps passing.

### D10 — the diversity metric is judged by the palette-swap case

§19.1's requirement — "palette swaps and small spacing changes receive a low diversity distance" —
rules out the obvious implementation. Hashing a candidate's node tree with its colors gives a restyle
the maximum distance, and the portfolio shows one design twice as two "diverse" options.

So seven of the nine components are structural hashes a restyle cannot move, the density statistics
are compared RELATIVELY (scale-free, so a producer cannot look diverse by changing units), and the
render embedding — the one a restyle dominates — carries the smallest weight of all. The palette-swap
and small-spacing cases are asserted as behaviour, alongside the complement: a genuine structural
change must still score high, or the requirement would be satisfied by a metric that returns a small
number for everything.

### D11 — the research-display carve-out is a separate function with literal-typed fields

§19.2 lets the internal evaluator show a blinded `not-evaluated` candidate to collect the outcome that
defines the research label, then forbids product exposure, acceptance and commit. Folding that into
`qualified: true` with a flag would put the product one boolean away from showing an unevaluated
candidate. `ResearchDisplayV1` types every one of those fields as a literal, so the forbidden values
are not inhabitants — and the gate refuses `not-evaluated` on **every** surface, tested over all
three.

### D7 — the F5 audit is total over all five confirmatory studies

A study whose binding was not supplied is reported as `assignment:binding-missing`, not skipped. §27
places F5 after F4, so all five exist by then, and an audit that could be passed by supplying less
would be the partial checklist F5 exists to refuse.

The cost, stated so nobody rediscovers it as a bug: this makes `auditFrozenPath` unusable as an
early partial check. A caller wanting one at F3 needs a different entry point, not a laxer audit.

---

## Findings this work surfaced

**§25's `samplingDiversityAndRefinementPolicyHash` bundles policies that different phases settle.**
Allocation is selected at F3 (C1/C2); refinement is selected at F4 (B2a/B2b). They share one
composite hash, so publishing B2a's refinement freeze moves a field C2's evidence was collected
under — and the audit cannot tell that only the refinement half moved. C2 is therefore invalidated
by a decision it did not depend on.

The audit is behaving correctly: it errs toward invalidation because the artifact does not let it
prove the exemption. The coarseness is in the spec's field grouping, not in the check. Splitting the
composite would be a §25 change and is not one to make unilaterally, so it is recorded here instead.

## Measured live, 2026-08-08 — the key arrived

Three facts, from four calls against `api.kimi.com/coding`. All three were previously guesses or
open questions, and one was a live defect.

1. **The endpoint DOES honour native `response_format`.** `structuredOutputMode` came back
   `native-response-format`. The prompted-JSON fallback is therefore dead code on this provider, and
   the `structuredOutput: true` capability declaration is now measured rather than argued from
   executability. A0's arms are not split by regime here.
2. **The catalogue does not publish the pinned model, and the endpoint serves under that name anyway.**
   Confirmed live, not carried from a note. This is the substitution the pricing anchor exists to
   detect, and it is real on the surface we actually have a key for.
3. **Determinism is unavailable.** The endpoint answers any temperature but its own with
   `400 invalid temperature: only 1 is allowed for this model`.

Fact 3 was a live defect, and the interesting part is how it survived. The constraint was ALREADY
measured and documented one file away, in `a0-provider-accounting.adapter.ts` — the pricing preflight
had dropped its temperature for exactly this reason. But `llmSourcePatchModel` still hardcoded
`temperature: 0`, so **A0's model-patch cell was unrunnable on the only provider the programme has a
key for** — and no offline test could see it, because every offline test injects a `generateObject`
stub that never reaches the wire. A stub answers happily whatever params it is handed.

Fixed by making the temperature an optional dependency (mirroring `a0-attempt-core.ts`, which had
already chosen that shape for this reason) and by adding two tests that assert **the wire parameters**
rather than the outcome. Asserting the outcome is what let the defect live.

**The consequence for the studies, which is not an implementation detail:** a judge or repair model
running on this surface is stochastic. §25's `modelBuildAndSamplingHash` must freeze that fact rather
than a temperature the run never got, and any study claiming reproducible judging on this provider is
claiming something the provider does not offer.

**Five cross-contract gaps the precedents work surfaced**, none fixed unilaterally:

1. `frontier-run/candidate-commit-artifacts.ts:141` — `FrontierContextCommitViewSchema.precedents` is
   `z.array(z.unknown())`, so nothing on the commit path validates that a committed candidate's context
   carried licensed precedents. Now tightenable against `PrecedentEvidenceSchema`.
2. The medium enum `['web','mobile','tablet','poster','banner','presentation']` is spelled inline in
   three contracts and exported from none.
3. §8.1's `GenerationScope` has no runtime enum: `candidate-commit-artifacts.ts` types `scope` as an
   id, so any string parses.
4. `FRONTIER_ARTIFACT_KINDS` has no precedent kind — fine while a precedent is a catalog record,
   blocking the day one becomes run-scoped.
5. `frontier-authoring/direction.ts:61` types `precedentRefs` with a stricter id grammar than
   `precedentId` uses, so a curated precedent could parse and still be uncitable by a direction.

**The `pnpm --filter server test` type-check gap bit twice more this session** — once in each
agent's work, both caught only by running `check-types` explicitly. The `Type Errors  no errors`
line covers `*.types.test.ts` only.

---

## Status

| Item | State |
|---|---|
| `FinalGenerationPathManifestV1` + submanifest resolution | done — committed `bc15d79` |
| Successor chain + change authorization | done — committed `bc15d79` |
| F5 frozen-path audit + invalidation report | done — committed `bc15d79` |
| Moonshot `generateObject` | done — committed `0edb8bb` |
| F2 context assembly (§11) — admission, budgets, omission manifest | done — committed `a3cc3e9` |
| §11.5 prompt-injection boundary | done — committed `ebdb704` |
| §11.3 versioned multi-signal ranker | done — committed `208be15` |
| F3 judge blinding + positional/verbosity bias | done — committed `061b8b0` |
| F3 judge-selection regret + taste-segment coverage | done — committed `1abfc39` |
| §19.1 diversity distance + §19.2 display gate | done — committed `592dbab` |
| §11.4 curated precedents + usage ledger | done — committed `8b9c5ee` |
| F2 context assembly — extraction from a snapshot, contextual renders | not started |
| Remaining §18.4 measures | done — committed `141b83d` |
| F4 acceptance gate + gate-derived round limits | done — committed `f5b0cfc` |
| F4 structured visual issues + immutable lineage | not started |
| Carry the repair-patch failure class and regime into A0's record | done — committed `85c03b2` |
| F2 multi-direction master-pool protocol | done — committed `aaa4437` |

## Carried, not hidden

- **The minimal PRICED provider call** stays open. Both reachable arms are subscription surfaces.
- **The A0 re-run** needs the Kimi key re-created by the owner; a fresh session does not inherit the
  scratchpad path, so nothing here re-runs the pilot.
- **The Appium Mac2 product journey** remains gated by the standing no-desktop-takeover instruction.

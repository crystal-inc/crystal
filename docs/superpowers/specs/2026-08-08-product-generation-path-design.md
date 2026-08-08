# Product generation path — design

**Date:** 2026-08-08
**Supersedes, for product purposes:** the §25 validation programme of
`2026-07-25-frontier-design-generation-architecture-design.md`. That document's engineering sections
(§7 principles, §10 contracts, §11 context, §17 gates, §20 refinement) remain authoritative. Its
study apparatus does not.
**Research base:** the six notes in `docs/superpowers/research/2026-08-08-*.md`. Every decision below
cites which one it rests on. A decision with no citation is a judgement call and says so.

---

## 1. What this builds, and what it stops building

**Builds:** one vertical. A user types what they want in the editor and gets a screen on the canvas
as editable native nodes.

**Stops building:** the validation programme. The owner's instruction on 2026-08-08 was explicit —
"to ma być produkt nie badanie, badania już robiliśmy". So the rater panel, the judge calibration
pools, B1/C1/C2/B2, the D1/D2 harnesses, §25.8's statistics, the confirmatory assignment bindings and
the manifest successor chain are **frozen, not deleted**. They are committed, pushed, and no longer on
the critical path.

**What survives from that work because the product needs it anyway:** Tier A/Tier B gates, copy-risk,
the context admission pass and its omission manifest, the §11.5 injection boundary, the diversity
fingerprint, bounded source repair, the master-pool reveal lattice (as a fan-out primitive, not a
study instrument), and Track A as the surface.

**Non-goals for this milestone.** Multi-screen flows. Refinement rounds. Any claim about output
quality. Automated selection between candidates (see D6 — this is a research finding, not caution).

---

## 2. Five things the research changed after the shape was approved

The design was approved in conversation before the research ran. The research contradicted it in five
places, and the corrections are the substance of this document.

| Approved | Corrected to | Because |
|---|---|---|
| gates filter candidates | gates **drive a repair loop**, with detailed feedback | generate-check-repair moved human pass rate 23.4% → 89.6%; detailed feedback beats binary by ~24 points |
| model output goes straight to the document | a **deterministic layout solver** runs after generation | removing the solver collapsed in-boundary correctness 94.9 → 14.1; LACE improved alignment 0.054 → 0.009 *while* fidelity improved |
| one screen per model call | **decompose per section**, validate each | monolithic 31.5–82.8% → piecewise 74.1–97.8%; and 0% validity at 369 fields across all frontier models — a cliff, not a slope |
| a judge orders the candidates | **no automated quality ordering at all** | judges are at ~50% on close pairs, and below a selector-quality threshold (~0.567) diversity is *actively harmful* |
| user picks one of N as feedback | **collect edits, not picks** | ranking feedback on UI designs agrees at 49.2% — chance — and training on it made the generator worse than its own baseline |

---

## 3. The pipeline

```
prompt + selection
      │
      ▼
context admission ──────────► omission manifest (typed, complete)
      │  (exists)
      ▼
planner: N direction hypotheses + one design-language contract per direction
      │  (DOES NOT EXIST — the central gap)
      ▼
diversity screen over the direction SET, before paying to realize
      │  (fingerprint exists; this use is new)
      ▼
per direction, per section: realize → validate → repair
      │  (realization exists; per-section decomposition is new)
      ▼
compile → native snapshot
      │  (exists)
      ▼
deterministic layout solver
      │  (DOES NOT EXIST)
      ▼
Tier A / Tier B / copy-risk ──► findings feed the repair loop above
      │  (exists; the feedback edge is new)
      ▼
canonical render
      │  (exists)
      ▼
present up to N, ordered by diversity — no quality claim
      │  (display gate exists; ordering must be rewritten)
      ▼
user picks → apply candidate operations → editable nodes
         (exists)
```

Two components do not exist and are the bulk of the work: **the planner** and **the solver**. One
component exists but is wired backwards: **the gates produce findings that nothing consumes.**

---

## 4. Decisions

### D1 — the product's representation is `design-program-v1`

Not because A1 proved it — A1 never ran. Because it is the only arm that materializes natively
without a browser and a converter in the production path, and because the compiler, the bounded
repair and the gates were all built against it. `html-css-v1` needs a browser; `native-dsl-v1-control`
was a control arm found to be biased in its own favour.

**Consequence we accept:** we do not get to claim it is the best representation. We are not claiming
anything.

**Action:** replace `createUnpublishedRepresentationFinalistAdapter`, which honestly answers "nothing
published" because A1 never produced a finalist, with a deliberate product choice. The refusal was
correct for a study and is wrong for a product.

### D2 — the planner exists, but the thesis is an affordance, not a quality claim

`DirectionHypothesisV1` has **zero consumers** today; the realization prompt takes a `directionId` as
a given string. So §7.6's "direction is not realization" is contracted and unbuilt, and that is why
multiple candidates would be palette swaps of one layout.

Structure-first planning is measured: an ablation gives it **+0.24 (+57%)**, about 2.7× the entire
revision-loop stack, replicated across four other systems. The shared design-language contract is
measured through registry compliance.

**But the thesis/IA half is essentially unmeasured**, and two results cut against it: one system with
*no* planning stage got its structure from a schema instead, and 24 professionals preferred an
unstructured high-fidelity alternative. Worse, **"design theater" is measured: over 25% of stated
rationale never reaches the artifact, and only 34% is functional.**

So: plan the structure, because that is what the evidence supports. Emit a thesis because §19.2 needs
one sentence to show beside each option — and treat it as **stated intent, never as a description of
the artifact.** Do not check it, do not score it, do not let it into any gate.

### D3 — decompose per section, validate per step

Monolithic generation of a whole screen is on the wrong side of a cliff, not a slope. Each section is
generated and validated before the next; a failure is local and repairable.

### D4 — the gates drive a repair loop, and their feedback must be detailed

Tier A/Tier B already produce structured findings. Nothing consumes them. Wire the loop: findings →
bounded repair → re-validate. Detail is worth ~24 points over a binary verdict, so the loop consumes
the findings themselves, never a pass/fail summary.

This is also the strongest available answer to "how do we know it is good": a verifier ensemble scored
**F1 0.79 against 0.21 for aggregated LLM judges**, and against a reference a deterministic checker is
**superhuman** — 99.4% and 96.5% where humans score 60% and 50%. It cannot tell us the design is good.
It can tell us it is broken, better than we can.

### D5 — a deterministic solver owns geometry

The model states intent; the solver produces coordinates. Without one, in-boundary correctness
collapses. The engine's auto-layout is the nearest existing mechanism and the starting point.

### D6 — no automated quality ordering, and this is a finding

Two independent research streams converge here, which is why it is a decision and not a preference:

- On **close pairs** — candidates from one generator on one prompt — judges score **~50%**. They score
  90–93% on far-apart pairs, which is not our case.
- Below a selector-quality threshold of **≈0.567**, generating diverse candidates and selecting among
  them is **actively worse than generating one**.

We are below the threshold. Therefore: candidates are ordered by computed diversity, presented with
their theses, and the human chooses. No score, no ranking, no "recommended".

And we add **no aesthetic scorer at all**, ever: aesthetic alignment drops unconventional-instruction
following from **96.5% to 38.1%**. Optimizing for an aesthetic score measurably destroys the
distinctiveness this product exists to produce.

### D7 — the feedback signal is edits, not picks

Ranking feedback on UI designs agrees at **49.2%**, which is chance, and training on it produced a
generator **worse than its own baseline**. So a pick tells us almost nothing, and a pick-trained model
gets worse. What the user *changes* after accepting is the signal. Instrument that.

### D8 — fan-out is agents-as-tools; never handoffs

A handoff *is* a tool call whose effect is to replace the active agent, and "active agent" is
single-valued. Two simultaneous handoffs are not slow, they are incoherent. Every handoff-based
architecture is sequential **by construction**. Parallelism lives in agents-as-tools and nowhere else.

### D9 — single writer at the commit gate, and completed work is immutable

Our own accident has a precise diagnosis: the class is **lost update**, and because `git add -A` has
no notion of authorship the behaviour is **deterministic, not a race** — retrying cannot help. One
measured discipline gives zero merge conflicts across **305 merges at 12 agents for ~1% wall-clock**:
ownership enforced at the commit gate plus immutability of completed work.

Counter-evidence recorded rather than buried: one study measured worktree multi-agent work scoring
**below a single agent** (63.8 vs 66.4) at 2.7× the cost, and both landmark pro-parallel results used
no framework at all.

### D10 — durability records outputs; it does not replay them

Concurrency itself causes nondeterminism through batch composition: **80 unique completions from 1,000
temperature-0 requests**, triangulated across three sources; batch-invariant kernels cost 24–56%. All
four durable-execution substrates require deterministic code, and one bans native parallel awaits
outright.

So the run log stores what the model **actually returned**, and resumption reads it. We never re-derive
a model output and assume we will get the same one. Related: an append-only log is necessary but not
sufficient — agents over-claim success **32–49%**, so log *observed* outcomes, not reported ones.

### D11 — how the program is serialized to the model is a first-class concern

Coordinate encoding alone moved layout fidelity **27.87 → 2.08** and cut tokens 29% in one measured
system. Our `DesignProgramV1` wire form has never been examined for this. It may be worth more than
the choice of model.

### D12 — exemplar retrieval is cheap and measured

Retrieval of exemplar layouts moved fidelity **13.59 → 3.45**, and it works at **K=1**. The curated
precedent work already built has measured value; one good exemplar is enough to matter.

### D13 — a token registry, not a prose style guide

Registry-conditioned generation reached **95.08% compliance against 84%** for a written guide. We have
a variable store; use it as the contract.

### D14 — we own the tool transport on the parallel path

Duplicate in-flight JSON-RPC ids cross-wire responses in six MCP SDKs — one report describes a user's
tool response delivered to a different conversation in production, triggered by a real client that
sends `id: 1` for everything. Unfixed on main in Python and TypeScript. MCP also deleted stream
resumability in 2026-07-28 **without adding idempotency**, so the spec requires retries it cannot make
safe.

We may speak MCP outward. We do not put someone else's client library on the path where our own
parallel calls are correlated.

### D15 — context management copies three mechanisms from opencode

Read at commit `fe82a1b`, version 1.18.15: compaction as a **durable ordered message** so history
selection is one indexed predicate rather than a rebuild; a **context epoch** that freezes the system
prompt and emits ambient changes as chronological messages so the provider's cache prefix never moves;
and **prune before summarize** — destructively drop old tool output while protecting a recent window.

### D16 — the injection boundary stays exactly as built

opencode's system prompts declare `system-reminder` tags authoritative while inserting file, web and
tool content verbatim with no escaping — a forgeable privilege-escalation channel — and its default
permission posture is allow-all. Our boundary already refuses this by construction: the instruction
slot takes ids into a hash-pinned registry, never text. The best-engineered open agent loop has this
hole; we do not copy it.

---

## 5. What we deliberately do not do

- No aesthetic scoring, ever (D6).
- No quality claim attached to ordering (D6).
- No training on picks (D7).
- No refinement rounds in this milestone; the acceptance gate exists and stays unreachable.
- No multi-screen flow; the design-language contract is built to span screens, but one screen ships
  first.
- No replay-based durability (D10).

---

## 6. Testing

The offline path is the contract. A prompt goes in against an injected provider double and editable
nodes come out in a document — end to end, no network. The gates already have tests; the new work is
the planner, the solver, the per-section loop and the repair edge.

One live smoke run on the Moonshot surface, as a gate rather than a measurement. Two constraints
measured there on 2026-08-08 bind it: native `response_format` **works**, and the endpoint rejects any
temperature but its own, so **determinism is unavailable and any run there is stochastic**.

For every test, the standard this project has been holding: ask what it would have caught. Four
Important findings in the last plan traced to plan text whose test code was never run, so assertion
*contracts* go in plans and assertion *code* gets written in a tool that executes it.

---

## 7. Open, and honest about it

**Nobody has benchmarked prompt → editable design document.** No benchmark exists for cross-screen
coherence either, and layer naming, grouping quality and auto-layout inference accuracy are unmeasured
*anywhere*. So the things that make our output editable — our actual differentiator — cannot borrow
evidence from anyone. They can be measured deterministically and cheaply, and we should build those
measures because no one else has.

**We still do not know how often the model emits a program that compiles.** The first A0 pilot failed
on our own output cap and a rejected temperature; both are fixed, and the question is still open. The
per-section loop is designed to survive a low rate, but the rate is the first number the pipeline
should report.

**The parallelism ceiling is the model, not the protocol.** The one person who measured it found models
are "generally less likely" to issue parallel tool calls even where the protocol allows it, and no 2026
study quantifies the real rate. Our fan-out is over *directions* we orchestrate, not over tool calls we
hope the model batches — which sidesteps this, but only because we do not depend on it.

**Superstep versus eager firing.** Fanning out directions of unequal latency hits a tradeoff two major
frameworks have filed against themselves 11 months apart: barrier scheduling gives deterministic
replay and charges the slowest branch on every step. Nobody has shipped eager per-edge firing that
preserves deterministic replay. We will meet this the first time one direction is much slower than its
siblings, and D10 already removes replay from our requirements, which widens our options.

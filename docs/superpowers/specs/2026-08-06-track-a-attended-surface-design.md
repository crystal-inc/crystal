# Track A — attended assisted-draft surface: design

**Date:** 2026-08-06
**Phase:** F1's last deliverable (§27: "Track A ships at the end of F1")
**Status:** design

Track A is the first time any of this program touches a user. Everything else in F0 and F1 is
substrate and study machinery; this is a product surface. That changes what "done" means: a defect
here is visible to a customer, and a *wording* defect is a claim we are not entitled to make.

---

## 1. What Track A is, and the three things it is not

§27 defines it as a human-in-the-loop generation surface, explicitly labelled as an assisted draft,
running on the same kernel, contracts and executor as Track B, taking no shortcuts on safety.

The negative half of that definition is the load-bearing part:

- **Not a portfolio.** One visible candidate, ever. No best-of-N, no alternatives rail, no "try
  again with variation".
- **Not judged.** No automated judge, no adaptive allocation, no refinement rounds. The only
  quality decision in the loop is a human's.
- **Not a claim.** "No quality claim of any kind in product copy. The permitted wording is
  'assisted draft', not 'professionally useful', and certainly not `frontier`."

§27 also states the trap directly: "Track A never acquires a capability by default." A capability
graduates from Track B only when its own gate passes. So the surface must be built such that adding
a portfolio, a judge or a refinement round is a *deliberate* change, not an easy one.

---

## 2. It is gated on A1, and that is not a formality

> **Track A ships at the end of F1**, on the provisional qualified representation … If A1 returns
> `no winner`, Track A does not ship either — an assisted draft still has to clear Tier A, Tier B,
> and copy-risk, and a representation that fails every floor cannot produce one.

So the surface is buildable now — the pipeline is representation-agnostic, since all three arms
converge on `CandidateOperation` — but **shipping** it is conditional on a study that has not run.

**Decision:** build the surface against the representation as a *parameter*, resolved from the
signed study manifest's finalist. A build that hard-codes `design-program-v1` would quietly assume
the answer A1 exists to produce. If no finalist is published, the surface must refuse to generate,
with an honest message, rather than fall back to a default.

---

## 3. What already exists

Almost all of the backend. This is a composition and presentation job, not a new pipeline.

| Track A requirement | Where it already lives |
| --- | --- |
| full Tier A + calibrated blocking Tier B | P5 (`frontier-qualification`) |
| complete copy-risk decision | P6 (`frontier-copy-risk`) |
| host-authored placement authorization | P4a |
| cumulative replay, commit capability, CAS, atomic commit, one-step undo | P4b, proven by the F0 exit journey |
| the `human-attested` floor | P5 Task 7 + the signed attended-interaction verifier |
| canonical render | P3b |
| generation through a representation arm | F1's three arms + the shared attempt core |

What is missing is the **product surface** in `packages/client/product` and the endpoint that drives
it. That is the whole of this design's build.

---

## 4. The loop

One screen, five states, no branches that produce a second candidate.

1. **Brief** — the user states what they want, in the frozen task-descriptor vocabulary. The target
   is the current selection or page, and the placement authorization is host-authored from it
   (§10.9): the client never proposes where the result lands.
2. **Generating** — truthful progress. §21's rule against fabricated progress applies; a spinner
   claiming a stage that is not running is a lie the user cannot check.
3. **Attest** — the canonical render, at the size it will occupy, with the qualification result
   beside it. The human decides. **This is the `human-attested` floor, not a preview**: the decision
   is signed, bound to the exact canonical render hash, and is what authorizes the commit.
4. **Committed** — the candidate is in the document. One `Cmd+Z` takes it back, whole.
5. **Rejected / blocked** — with the reason, in the user's terms, and no second candidate offered.

### Why rejection must not offer a retry button

A retry that reuses the brief is a second candidate. Two candidates seen by one human is a portfolio
of two, and §27 forbids a portfolio. The user may of course start a new generation — but that is a
new brief, a new authorization, and a new run, and the surface must not present it as "try again
with the same request", because that framing is best-of-N with the N hidden in the user's patience.

---

## 5. The wording rule, made mechanical

"No quality claim of any kind in product copy" is the requirement most likely to erode, because copy
gets edited by people who have not read §27, and because the tempting words are exactly the ones a
marketer reaches for.

**Decision:** the permitted vocabulary is a frozen list, and a test asserts every user-visible string
in the Track A surface draws from it. Forbidden substrings include `professional`, `frontier`,
`best`, `optimal`, `high-quality`, `production-ready`, and superlatives generally. The label is
"assisted draft".

This is the same shape as P5's derived hashes and P6's structural refusals: make the wrong thing
fail a check rather than depend on everyone remembering.

---

## 6. Consent, because Track A's other purpose is data

§27: Track A "exists to ship value **and** to generate the consented usage, acceptance, repair, and
rejection data that B0, E1c, and F all need". So the surface is also an instrument — and that makes
consent a first-class part of it, not a footer link.

**Decision:** retention is opt-in and per-workspace, the surface states plainly what is retained
(brief, candidate, canonical render, the attestation decision, and any post-commit repair), and a
run whose workspace has not consented emits no retained record at all. §23's provenance rules and
E1c's "no permanent implicit memory" policy both point the same way: an un-consented observation is
not evidence we may keep.

---

## 7. What this design deliberately does not decide

- **Where the entry point lives** in the editor's UI (toolbar, panel, command palette) — a product
  placement question, not a safety one.
- **The brief's input affordances** beyond the task-descriptor vocabulary.
- **Visual design of the surface** — it inherits `@repo/ui-kit`.

---

## 8. Bounded authority

**BA-1.** Building this surface is not shipping it. §27 gates the ship on A1 producing a finalist,
and A1 has not run. Nothing in this document authorizes exposure.

**BA-2.** Track A observations are never confirmatory evidence. §27: its results are "**not**
confirmatory evidence for any gate in §25". Any analysis built on Track A data must carry that
label, and the retention record's own schema is the right place to carry it so a later reader cannot
mistake its provenance.

**BA-3.** The one-candidate rule is not a UI preference. It is what keeps the surface outside
Track B's gated territory. A change that shows a second candidate moves the product into a category
whose gate has not passed.

**BA-4.** The `human-attested` floor carries no research authority (§17.3). A user accepting a draft
says the draft was acceptable to that user, not that the system meets a quality bar.

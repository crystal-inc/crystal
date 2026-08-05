# P6 Copy-Risk Substrate — Progress

## Status

`IN PROGRESS` — design and plan accepted; Task 1 next.

## Accepted basis

- Design: `docs/superpowers/specs/2026-08-05-f0-p6-copy-risk-design.md`
- Plan: `docs/superpowers/plans/2026-08-05-f0-p6-copy-risk.md`
- Predecessors: P5 `IMPLEMENTED`; P4a/P4b `COMPLETE / CLEAN`; P4c Tasks 1–6 `COMPLETE`.

## Current task

- Task 1 — shared bounded-parse move plus the ten copy-risk contracts (TDD).

## Scope guard

- `.private/glaze-ai`, the Task 10 / EXT-2 set, and the pre-existing untracked
  `apps/server/.private/` symlink must remain untouched and unstaged.
- No GUI/mouse/keyboard automation. CLI and headless only.
- Disk was at 2.0 GiB free at P6 start — TypeScript only, no Rust builds.

## Design decisions taken during research

1. **F0 has two honest eligible paths, not one.** `not-applicable` with a proven-empty
   governed-source set, and `safe` carrying a verified two-blinded-reviewer override. A non-override
   `safe` over a non-empty source set needs a calibrated precedent modality F0 does not have, so it
   is rejected rather than waved through. The override path is the direct structural parallel to
   P5's `human-attested` floor: a human decides while the machine is uncalibrated.
2. **The forbidden-principal set is derived where its data lives.** §23.5 requires rederiving it
   from the signed run branch rather than trusting the assignment payload. The run branch is in the
   event stream, which P6 cannot read and P4c can — so P4c derives it and P6 enforces SET EQUALITY,
   which is exactly what the clause protects against. One new port input field.
3. **`mediumThresholds` is keyed by medium**, one threshold per medium applied to all three
   dimensions — the literal reading of the field name and its flat numeric type. Recorded so the
   choice is visible; a per-dimension refinement would be a policy-schema change.
4. **`bounded-parse` moves to `contracts/shared/`.** P6 is its genuine second consumer, and the
   module never depended on qualification. Reuse-down, not a bridge.

## Bounded-authority notes

Five, recorded in design §9 (BA-1 … BA-5): similarity scores are a transported arithmetic input for
want of feature extractors; the calibrated precedent modality stays closed for want of a corpus;
reviewer attestations are service-signed with identity bound through the authenticated session;
the forbidden set is `{ run owner, accepting principal }` until the event stream records per-branch
roles; tombstone propagation beyond rejecting a tombstoned source is not P6's to enforce.

## Verification log

- (Task 1 pending.)

# P7 Bounded Source Repair — Progress

## Status

`IMPLEMENTED` — contracts and the seven-path validator are complete and committed.

## Accepted basis

- Architecture spec §10.6a (the contract families and every hash equality are fully specified there,
  so P7 needed no separate design document — the spec IS the design).
- Plan map open item 1 resolved as the map itself proposed: **F0's repair framework is
  fixture-driven**, with no compiler in scope. The diagnostic set enters as a hash
  (`diagnosticSetHash`), which is exactly what the artifact chain needs to bind; producing real
  parser/schema/compiler diagnostics is F1's compiler work.

## Design decisions

1. **The closed policy union is made STRUCTURAL, not validated.** §10.6a says disabled and
   deterministic-only modes "cannot carry a repair prompt, model assignment, nonzero model-attempt
   allowance, output-token budget, or model cost". Those are literal `0`/`null` types per mode, so a
   disabled policy carrying a model budget cannot be expressed at all — stronger than a rule that
   could be forgotten.
2. **`policyHash` is derived** and verified on parse, matching the discipline policy and the
   copy-risk policy. All three now share one identity rule.
3. **Zero ceilings and empty diagnostic allowlists are schema-invalid**, per the spec's explicit
   instruction that they are "not interpreted as defaults".
4. **Paid/model patch mode is disabled for F0 by policy, not by code.** The validator rejects every
   model path under a non-model policy, so F0 ships the mode-disabled behaviour §27 requires while
   the model path stays implemented and testable for when it is enabled.

## Verification log

- Task red: `contracts/frontier-source-repair` and the validator did not exist. One further causal
  red: `z.intersection` of a STRICT discriminated union with an extra `policyHash` object rejects
  the very key it adds, so `policyHash` had to move into each union member.
- Green, private server commit `9d2a1e8`:
  - all §10.6a contract families with the seven-path artifact discriminant;
  - the validator enforces every equality the prose states: attempt/artifact policy agreement,
    attempt input equals the input ref, per-path outcome membership, effective-source presence per
    path, `not-needed` may not change the source, `repaired` closes
    `attemptedOutput === output === effectiveSourceRef.sha256`, normalization's ref IS the effective
    source and carries no patch hash, the patch content hash equals the attempt's `patchHash`, the
    patch's base and diagnostic set match the attempt, and every policy bound holds;
  - model spend under a non-model policy is rejected, so a deterministic-only run cannot quietly
    bill model tokens.
- Targeted: 16/16 tests pass, covering all three successful paths, all four failure paths, and each
  equality independently.
- Full server after P7: 108 files, 973 tests pass, no type errors; typecheck and
  `lint --max-warnings 0` pass.

## Remaining for a later phase

- Real parser/schema/compiler diagnostics (F1's compiler).
- The deterministic normalizer implementation per source kind: the policy names a
  `normalizerVersion` and the artifact chain binds its output, but F0 has no source representation
  to normalize yet.
- Wiring the validator into Tier A's A13 once a candidate producer emits repair artifacts; A13
  currently fails closed on any non-null `sourceRepairRef`, which is correct while nothing produces
  one.

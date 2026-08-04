# Task 3 Implementer Report

## RED

Added parser and authority regression coverage before the implementation, then ran:

```bash
pnpm --filter=@repo/workspace test -- __tests__/operations/candidate/candidateOperation.test.ts __tests__/operations/candidate/candidateAuthority.test.ts __tests__/operations/candidate/candidatePlaceAuthority.test.ts
```

Result: expected failure. `placeCandidateRoot` was an unknown operation kind,
`candidate-place` was an unknown authority mode, a valid placement suffix could
not reference its authorized existing parent, and a missing suffix was accepted.

## GREEN

Implemented the closed operation parser/envelope and `candidate-place` authority
grammar. Placement is rejected by create and patch, keeps the ordinary mutable
region empty, and only permits the explicit terminal placement operation to name
the authorized existing parent. The suffix scanner checks every envelope before
reporting a grammar violation and requires a non-empty, contiguous, ordered,
set-exact root-binding suffix.

Verification commands and results:

```bash
pnpm --filter=@repo/workspace test -- __tests__/operations/candidate/candidateOperation.test.ts __tests__/operations/candidate/candidateAuthority.test.ts __tests__/operations/candidate/candidatePlaceAuthority.test.ts
# 3 files passed, 95 tests passed

pnpm --filter=@repo/workspace test -- __tests__/operations/candidate/applyCandidateOperations.invariants.test.ts
# 1 file passed, 8 tests passed

pnpm --filter=@repo/workspace check-types
# passed

pnpm --filter=@repo/workspace lint
# passed

git diff --check
# passed
```

## Files

- `packages/workspace/src/operations/candidate/candidateOperation.ts`
- `packages/workspace/src/operations/candidate/candidateAuthority.ts`
- `packages/workspace/__tests__/operations/candidate/_fixtures.ts`
- `packages/workspace/__tests__/operations/candidate/candidateOperation.test.ts`
- `packages/workspace/__tests__/operations/candidate/candidateAuthority.test.ts`
- `packages/workspace/__tests__/operations/candidate/candidatePlaceAuthority.test.ts`
- `packages/workspace/__tests__/operations/candidate/applyCandidateOperations.invariants.test.ts`

## Commit

`feat(workspace): add candidate-place operation authority`

## Concerns

The shared executor's execution/reference-order and mutation support for the new
operation remain intentionally outside this authority-only task. This task adds
the closed operation representation and validates its authority grammar without
widening ordinary mutable-node access.

## Fix Round 1 — Authority Trust Boundary

**Base SHA:** `4d2cb979c`

### RED

Added regressions for an accessor-backed candidate-place envelope, a non-plain
prototype envelope, and a 10,001-field authority envelope. Before the fix:

```bash
pnpm --filter=@repo/workspace test -- __tests__/operations/candidate/candidateOperation.test.ts __tests__/operations/candidate/candidateAuthority.test.ts __tests__/operations/candidate/candidatePlaceAuthority.test.ts __tests__/operations/candidate/applyCandidateOperations.invariants.test.ts __tests__/operations/candidate/candidateAuthorityEnforcement.test.ts
```

Result: 3 new candidate-place authority tests failed. The parser read the
accessor, accepted the prototype-backed envelope, and dispatched the oversized
envelope as an unknown mode. The enforcement fixture was also updated to use a
genuinely unknown `candidate-future` mode rather than the now-valid
`candidate-place` mode.

### GREEN

`parseCandidateAuthority` now captures the whole authority with bounded,
descriptor-safe canonical cloning before reading `mode`. All authority modes
retain their existing parse behavior after that boundary; cloned arrays and
objects are capped at 10,000 entries and the input is capped at 8 MiB.

```bash
pnpm --filter=@repo/workspace test -- __tests__/operations/candidate/candidateOperation.test.ts __tests__/operations/candidate/candidateAuthority.test.ts __tests__/operations/candidate/candidatePlaceAuthority.test.ts __tests__/operations/candidate/applyCandidateOperations.invariants.test.ts __tests__/operations/candidate/candidateAuthorityEnforcement.test.ts
# 5 files passed, 126 tests passed

pnpm --filter=@repo/workspace test
# 46 files passed, 434 tests passed, 1 skipped

pnpm --filter=@repo/workspace check-types
# passed

pnpm --filter=@repo/workspace lint
# passed

git diff --check
# passed
```

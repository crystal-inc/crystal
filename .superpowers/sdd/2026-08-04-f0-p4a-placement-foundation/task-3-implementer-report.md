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

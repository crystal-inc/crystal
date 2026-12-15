---
name: ticket-driven-development
description: Use when an approved ticket set from to-tickets is ready for implementation after the user chooses an execution control level.
---

# Ticket-Driven Development

Execute an approved ticket graph with a fresh implementer and the same quality
gates for every ticket. The control level changes only when the user reviews
progress.

## Preconditions

Start only after the user selects one exact mode:

- **Step by step (more control)**: pause after every verified ticket.
- **Autonomously to completion (less control)**: continue until completion, a
  real blocker, or a decision that changes the approved scope.

Keep these labels in English. Require an approved spec and a stable ticket-set
handle for an exact, digest-protected manifest.

Read `.oneagent/context/issue-tracker.md`, `.oneagent/context/domain.md`, relevant
domain context and ADRs, then [RUNBOOK.md](references/RUNBOOK.md).

**REQUIRED SUB-SKILL:** Use `using-git-worktrees` to create or verify an isolated
feature workspace. Never implement directly on `main` or `master` without
explicit consent.

## Execution

1. Resolve and validate the manifest, graph, workspace baseline, and recovery
   ledger exactly as RUNBOOK describes.
2. Choose one ready frontier ticket deterministically. Record its `BASE` and a
   pre-dispatch ledger state before changing tracker state.
3. Set the ticket active, record the result, then dispatch exactly one fresh
   subagent with no inherited conversation. Give it the ticket brief, workspace,
   `BASE`, report path, and [IMPLEMENTER.md](references/IMPLEMENTER.md).
4. **REQUIRED SUB-SKILL:** The implementer uses `implement` and owns only that
   ticket. It never changes tracker state.
5. Treat its report as a claim. **REQUIRED SUB-SKILL:** Apply
   `verification-before-completion`: inspect the complete diff and commits,
   verify every acceptance criterion, run the complete affected-scope suite,
   and confirm Standards and Spec review has no actionable findings.
6. Correct failures as RUNBOOK describes. After the gate passes, record evidence,
   set the tracker complete, and only then mark the ledger complete.
7. In step-by-step mode, show the evidence and next frontier, then wait. In
   autonomous mode, continue without asking between tickets.

Stop only for an unrecoverable blocker, an approved-scope contradiction, an
invalid graph, or an uncleared load-bearing finding. Persist the exact resume
point before reporting it.

## Final gate

After all tickets complete, re-fetch the manifest and graph.

**REQUIRED SUB-SKILL:** Run `code-review` from the branch fork point against the
parent spec, then apply `verification-before-completion` with the repository-wide
suite, typecheck, build when present, and spec-specific checks.

Present one consolidated evidence report. Preserve the recovery ledger until
integration is decided.

**REQUIRED SUB-SKILL:** Use `finishing-a-development-branch` for integration.

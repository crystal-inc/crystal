---
name: implement
description: Use when implementing an approved spec or one implementation ticket.
---

# Implement

Implement exactly one supplied spec or ticket. If the caller provides a fixed
point or report path, preserve both throughout the run.

1. Read the complete requirements source, parent-spec pointer, domain context,
   relevant ADRs, and repository instructions.
2. Resolve ambiguity before editing. Surface any contradiction that would change
   the approved scope.
3. **REQUIRED SUB-SKILL:** Use `tdd` at the pre-agreed seams where possible. Run
   focused tests and the affected typecheck/build commands regularly.
4. **REQUIRED SUB-SKILL:** Apply `verification-before-completion` to every
   acceptance criterion. Before reporting `DONE`, run the complete
   test/typecheck/build suite for the ticket's affected scope.
5. Commit the implementation to the current branch.
6. **REQUIRED SUB-SKILL:** Run `code-review` from the supplied fixed point,
   passing the requirements source explicitly. The review must include both
   Standards and Spec axes.
7. Resolve every actionable finding, re-run the complete affected-scope suite,
   commit the fixes, and repeat the scoped review. Return `BLOCKED` rather than
   `DONE` while a load-bearing finding remains.

Run the full repository test suite only when the ticket, repository instructions,
or caller requires it. A multi-ticket orchestrator owns the final full suite.

When a report path is provided, write the commits, acceptance-criteria evidence,
commands and results, both review verdicts, open findings, and final status there.
Do not update issue-tracker status; the caller owns completion state.

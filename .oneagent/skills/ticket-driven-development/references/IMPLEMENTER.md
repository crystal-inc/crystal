# Implementer contract

Own exactly one ticket in the provided workspace.

1. Read the ticket brief first. Treat it as the requirements source.
2. **REQUIRED SUB-SKILL:** Use `implement` with the provided ticket brief, fixed
   point, and report path.
3. Read only the linked domain context and ADRs relevant to the ticket.
4. Keep changes within the ticket. Surface a contradiction instead of silently
   changing the approved scope.
5. Leave tracker status and the progress ledger to the orchestrator.

Write the full report to the provided report path:

- status: `DONE`, `DONE_WITH_CONCERNS`, `NEEDS_CONTEXT`, or `BLOCKED`
- commits created
- acceptance criteria addressed
- test/typecheck/build commands and exact results
- Standards and Spec review results, including any open findings
- files changed and concerns

Return only the status, commit SHAs, one-line verification summary, concerns,
and report path. If blocked or missing context, include the exact reason in the
return message.

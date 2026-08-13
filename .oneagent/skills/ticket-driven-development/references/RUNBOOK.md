# Ticket execution runbook

## Recovery workspace

Resolve the skill directory and run:

```bash
<ticket-driven-development-dir>/scripts/ticket-workspace '<ticket-set-handle>'
```

It prints a git-ignored directory under `.superpowers/ticket-driven/`. Store:

- `progress.md` — durable ledger
- `tickets/<id>.md` — fetched snapshots
- `reports/<id>.md` — implementation and correction evidence

Start the ledger with the stable handle and manifest SHA-256 digest. Record the
control mode, tracker, parent spec, branch, worktree, fork point, initial dirty
paths, exact graph, and every state transition. Per ticket, keep status, base,
head, commits, dispatch state, verification, tracker update, and findings.

On resume, require the same handle and manifest digest and confirm recorded
commits remain reachable. Stop on manifest drift. Never redispatch a verified
complete ticket.

## Graph

Resolve membership only from the referenced manifest. Fetch each listed
ticket's full body, requirement-amending comments, status, parent, and blocking
relations. Save snapshots.

Require stable IDs, acceptance criteria, a matching parent spec, resolvable
blocking edges, and an acyclic graph. The frontier is every incomplete ticket
whose blockers are complete. Re-fetch and recompute it after each completion.
Choose by tracker priority/order, then stable ID. Work sequentially in one
workspace.

## Crash-safe ticket transition

Before any tracker write, append `running`, `BASE`, and `dispatch: not-started`
to the ledger. Set the tracker active and record its result. Immediately before
dispatch, record `dispatch: started`.

On resume, reconcile every non-complete ledger entry before dispatch:

- `running` plus tracker not active: set it active, then continue.
- `running` plus tracker active and `dispatch: not-started`: dispatch once.
- `dispatch: started` without a usable report: resume that implementer when
  available; otherwise inspect `BASE..HEAD` and dispatch a replacement with the
  existing evidence instead of assuming a clean start.
- `dispatch: started` with a usable report but incomplete verification: record
  `verifying` and run fresh independent verification without redispatching
  implementation.
- tracker complete but ledger incomplete: independently re-verify reachable
  commits before reconciling; never trust tracker state alone.

## Ticket brief and correction

Include the snapshot, parent-spec pointer, relevant context/ADR pointers, and
decisions or interfaces produced by blockers. Do not pass controller conversation
history. Dispatch one fresh implementer with `fork_turns: none` when supported;
never run two implementers concurrently in the workspace.

If independent verification fails, resume the same implementer with exact
evidence. Allow three correction-and-verification rounds. If it is unavailable
or stuck, send one fresh replacement the brief, report, commits, and open
findings. Mark blocked if a load-bearing finding remains.

After verification passes, record HEAD, commits, commands, results, and review
verdicts. Set tracker complete; mark the ledger complete only after that update
succeeds.

## Final evidence

Confirm every manifested ticket is completed, every ledger commit is reachable,
and the working tree differs from its recorded baseline only as expected. Keep
the ledger as the recovery map until branch integration is decided.

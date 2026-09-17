# Task C4 Report: Frozen Algorithm Runtime and Interpreter

## Result

- Status: implementable scope complete; two dependent frozen conflicts recorded
- Runtime API remains exactly `step()` and `wake()`; `DesignRunCore` is unchanged.
- The private `RuntimeAuthorizationResolverV1` has exactly four methods:
  `requireNodeAuthorization`, `authorizeFollow`, `freezeDeclaredWait`, and
  `authorizeWake`.
- M is the only terminal owner. A/B/C/RB cannot construct a final outcome.
- Model outputs are parsed as strict, detached data and can only request
  `FOLLOW`, `WAIT`, or the single M-owned `TERMINAL` transition.

## Implemented authorization

- Exact generated-catalog result-kind enforcement for all physical nodes.
- Exact physical edge, runtime-ingress, and five typed profile-adapter routes;
  every replaced physical edge is suppressed.
- Full M checkpoint-origin matrix, command/fence binding, ten resume routes,
  six wait-preserving controls, eight interrupt rows, deadline authority, and
  stale-result quarantine.
- C checkpoint verification requires the complete available fence bundle,
  including non-null exact candidate identity.
- Task 7 wake results cross a closed, detached, deep-frozen adapter and receive
  a runtime-checkable opaque brand backed by a private `WeakSet`. The runtime
  cannot accept a structural tuple fabricated outside that adapter and does
  not restate Task 7 route policy.
- `enteredByRoute` is authoritative state. Step identity and M/C checkpoint
  origins compare caller input with the authority snapshot.
- Stable addendum diagnostics include `WAIT_FENCE_MISMATCH`,
  `TERMINAL_AUTHORITY_VIOLATION`, `WAIT_ORIGIN_NOT_FOUND`,
  `WAIT_ORIGIN_AMBIGUOUS`, `PROFILE_ADAPTER_REQUIRED`, and
  `PROFILE_ADAPTER_ROUTE_MISMATCH`.
- `ALGORITHM_HANDLER_REGISTRY_COVERAGE` and `ALGORITHM_RUNTIME_COVERAGE` are
  static, typed registration exports with unique test-ID literals.

## TDD and verification

RED tests were added before each review fix for wrong Task 7 tuple members,
unbranded/proxied/accessor/additive authority results, authoritative route
spoofing, absent C candidate fences, and exact stable error codes.

Final focused evidence:

```text
frontier-run/v2 domain: 160/160 PASS
algorithm runtime:      115/115 PASS
API frontier-run/v2:    148/148 PASS
Prettier:               PASS
ESLint:                 PASS
```

Full server typecheck retains exactly 55 pre-existing unrelated diagnostics
and has zero diagnostics under `frontier-run/v2`.

Freeze evidence:

```text
dossier: 6 documents, 1313 nodes, 3253 edges, 514 validator tests
authorization addendum: 4 waits, 5 adapters, 1 ingress, alg2_m_terminal
catalog check: byte-identical, 3035102-byte profile, 3345783-byte TypeScript
```

Two independent read-only audits returned PASS for the implementable C4
scope, with no remaining Critical or Important implementation findings.

## Frozen dependent conflicts

1. Public `RunCommandV1` does not freeze a mapping from direct C decision
   commands to Task 7 value-policy/manual-review/approval resume selectors.
   Unsupported commands fail closed as `WAKE_COMMAND_UNMAPPED`.
2. Profile adapter rows freeze semantic `artifactEffect` text but provide no
   typed artifact-body transform/attestation seam. Routing and suppression are
   enforced; content semantics are not invented from metadata or `schemaId`.

These conflicts block only the dependent C direct-command and artifact-body
materialization slices. They require new approved contract authority and were
not hidden by changing the six-hash dossier or the authorization freeze.

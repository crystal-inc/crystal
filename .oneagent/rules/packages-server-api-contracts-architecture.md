---
name: "@repo/api-contracts architecture"
description: "Architecture and API docs for @repo/api-contracts"
globs: "packages/server/api-contracts/**"
applyTo: "packages/server/api-contracts/**"
---

# @repo/api-contracts

Shared oRPC and Zod contracts consumed by the web/native product and implemented
by the server. One `apiContract` registry types the RPC client with no codegen.

## Product surfaces

| Namespace            | Responsibility                                                                |
| -------------------- | ----------------------------------------------------------------------------- |
| `agent`              | Document-scoped design sessions, turns, models, event stream and durable Undo  |
| `ai`                 | Conversation turns, model discovery and native agent controls                 |
| `localAi`            | Proven device connections, fenced execution receipts and device conversations |
| `specializedWork`    | Capability-scoped canvas delegation and evidence-backed results               |
| `frontierRun`        | Durable design runs: admission, observation, review and commands              |
| `capture`            | Web page capture into an editable layer tree                                  |
| `profile`            | Read and update the signed-in account profile                                 |
| `canvasAutocomplete` | `.crystal` completions for the canvas ghost and content-free decision reports |

A conversation turn that does not complete names its cause with a closed
`failureCode` (`ConversationTurnFailureCodeSchema`, also optional on
`run.terminal`). It never carries provider text; the client owns the words.

`agent` is mounted at `/rpc/agent/*`. It creates and lists document sessions,
sends and cancels turns, lists available models, streams session events, reads
authorized look images, and lists and undoes eligible turns. Its event payloads use the closed
`AgentSessionEventPayloadSchema` vocabulary: `turn.queued`, `turn.started`,
`turn.completed`, `turn.failed`, `turn.cancelled`, `message.delta`,
`message.completed`, `tool.started`, `tool.completed`, `tool.failed`,
`look.image`, `review.lint`, `review.critique`, `agent.spawned`,
`agent.completed`, `turn.undone` and `notice`. Each root session has a gapless, increasing
`seq`; `events` resumes after `sinceSeq`, and child entries carry `sessionPath`.
Failure and notice codes are closed as well, so the client can choose its own
wording without parsing model text.

`listUndoableTurns` reads server eligibility. `undoTurn` applies one durable
compensation to the document and records a receipt, so the same turn cannot be
undone twice across reloads or tabs. The result distinguishes a full undo,
partial undo, conflict and an already consumed receipt. Later user edits win
over overlapping agent changes; unrelated changes can still be reverted.

`workspace-realtime` is not an RPC namespace: it publishes the workspace socket's
subprotocol names per session carrier (current and retired), the close codes
both ends act on, and the author of a document update (`author.ts`: a user, or
an agent run acting on behalf of one, carried in `X-Document-Author`). Only the
author vocabulary is shared; the full realtime frame schemas still live on each
side.

`frontierRun` exposes the v2 protocol. Retired draft, attended and development
route contracts are not published. Canvas generation has one durable server
execution path; no client-side candidate writer or legacy completion terminal
belongs in this package.

A run's `authoring` is `candidate` (the default) or `crystal`. A crystal run
writes `.crystal` patches straight into the live document, inside the page
roots it owns (`ownedRootIds`, at most 256; `GRANT_OWNERSHIP` hands it more).
Each write is a durable `PATCH_APPLIED` event, ownership changes are
`OWNERSHIP_CHANGED`, and a run that wrote ends with the `CRYSTAL_APPLIED`
outcome. The snapshot carries `authoring`, `ownedRootIds` and
`lastAppliedServerSequence`.

## Structure

```text
src/
├── agent/               — sessions, turns, models and closed event vocabulary
├── ai/                  — native conversations and agent execution
├── local-ai/            — explicit offerings, closed device commands and execution fences
├── specialized-work/    — scoped invocation, result evidence and transport limits
├── frontier-run/v2/     — requests, events, snapshots, artifacts and commands
├── capture/             — capture contract and diagnostics
├── profile/             — signed-in account profile contract
├── canvas-autocomplete/ — bounded complete request/response and closed decision/rejection reports
├── workspace-realtime/  — workspace socket subprotocols, close codes and update author
├── web-import/          — normalized editable layer tree vocabulary
├── plugin-network/      — broker claims and network request/response vocabulary
└── index.ts             — public exports and namespaced RPC registry
```

The specialized-work `transport.js` entry can also be consumed by the plain Node
canvas bridge. Its declaration file shares the same bounded wire limits with
TypeScript callers. `plugin-network` exports shared vocabulary but is not yet
mounted in `apiContract`.

## Ownership

A contract belongs here when the public product consumes it. Server-only
contracts remain in the private `crystal-server` repository. The server workspace
at `apps/server` is a symlink into that repository, so server implementation and
shared contract changes span two repositories.

Each feature owns its schemas. Keep them vendor-neutral, validate incoming
values at the transport boundary, and import them directly from their owner.
The server mounts namespaced procedures under `/rpc/<namespace>/<procedure>`;
`@repo/product` uses one typed RPC client for all product surfaces.

## Verification

```bash
pnpm --filter @repo/api-contracts test
pnpm --filter @repo/api-contracts check-types
```

Model summaries declare `executionLocation` (`device` or `crystal`) and explicit
availability. Offering IDs are opaque catalog keys. Devices accept only the
closed local-AI command vocabulary; CLI paths, shell arguments and account
credentials are outside the wire protocol. Protocol version 1 bounds envelopes
to 8 MiB and emitted text chunks to 64 KiB of UTF-8. Device result publication
uses assignment fences and monotonic sequences; acknowledgments represent
durable downstream acceptance.

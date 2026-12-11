---
name: "@repo/api-contracts architecture"
description: "Architecture and API docs for @repo/api-contracts"
globs: "packages/server/api-contracts/**"
applyTo: "packages/server/api-contracts/**"
paths:
  - "packages/server/api-contracts/**"
---

# @repo/api-contracts

Shared oRPC and Zod contracts consumed by the web/native product and implemented
by the server. The `apiContract` registry types the RPC client without codegen.

## Product surfaces

| Namespace            | Responsibility                                                   |
| -------------------- | ---------------------------------------------------------------- |
| `agent`              | Document design sessions, turns, models, events and durable Undo |
| `localAi`            | Device offering discovery and bounded text turns                 |
| `capture`            | Web page capture into an editable layer tree                     |
| `profile`            | Signed-in account profile                                        |
| `canvasAutocomplete` | `.crystal` completions for the canvas ghost                      |

`agent` is mounted at `/rpc/agent/*`. It creates and lists document sessions,
sends and cancels turns, lists available models, streams session events, reads
authorized look images, and lists and undoes eligible turns. Each root session
has a gapless, increasing event sequence; `events` resumes after `sinceSeq`.
Subagent events share the root log with `sessionPath: [childSessionId]`.
`agent.spawned` records the child IDs, parent `spawn_agents` tool call, task index,
frame, name, brief and model; `agent.completed` records status and failure code.

`listUndoableTurns` reads server eligibility. `undoTurn` applies one durable
compensation to the document and records a receipt, so the same turn cannot be
undone twice across reloads or tabs. Later user edits win over overlapping
agent changes; unrelated changes can still be reverted.

Attachments use `prepareAttachmentUpload` (a staged tus upload ticket),
`completeAttachmentUpload`, and `attachUrl`. A message accepts up to 8 attachments;
uploads are limited to 10 MiB each and to the declared media types.

`workspace-realtime` exports socket subprotocols, close codes and update-author
vocabulary. It is not an RPC namespace. `workspace-realtime/compact` is protocol
v4, the socket of a compact document (`@repo/document-ops`): a cursor hello,
`batch` frames, `batchAccepted` / `batchRejected` / `headAdvanced` answers, the
`CDR1` snapshot envelope, and the closes that keep one protocol family per
document (`4426` + `document format compact` for a v2/v3 client, `4427` for a v4
client on a Yjs document). `plugin-network` exports shared broker
vocabulary and is not mounted in `apiContract`.

## Structure

```text
src/
├── agent/               — sessions, turns, models, events and attachments
├── local-ai/            — device offerings and bounded execution
├── capture/             — capture contract and diagnostics
├── profile/             — account profile contract
├── canvas-autocomplete/ — bounded completion and decision reports
├── workspace-realtime/  — socket protocol (v3 Yjs, v4 compact) and update author
├── web-import/          — normalized editable layer tree
├── plugin-network/      — broker vocabulary
└── index.ts             — public exports and RPC registry
```

## Ownership

Public product contracts belong here. Server-only contracts live in the private
`crystal-server` repository. The server workspace at `apps/server` is a symlink
into that repository, so implementation and shared contract changes span two
repositories.

Each feature owns its schemas. Validate incoming values at the transport
boundary and import schemas from their owner. The server mounts namespaced
procedures under `/rpc/<namespace>/<procedure>`; `@repo/product` uses one typed
RPC client for all product surfaces.

`local-ai/agents/` owns the open agent id (`claude`, `codex`, `acp:<registryId>`)
and the agent catalog. The catalog is local helper/native/product data only,
carried by the `agent-catalog` helper frames, and never enters
`AgentModelDiscovery`, whose adapter enum the hosted server parses and which
therefore stays closed.

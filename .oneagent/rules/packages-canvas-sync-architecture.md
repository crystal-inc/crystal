---
name: "@repo/canvas-sync architecture"
description: "Architecture and API docs for @repo/canvas-sync"
globs: "packages/canvas-sync/**"
applyTo: "packages/canvas-sync/**"
---

# @repo/canvas-sync

Crystal's **local document API**, the **reconciler** that decides what sync does,
and the **Figma client** that is the API's first caller.

Zero runtime dependencies. Nothing here imports Yjs, `@repo/workspace`, a socket,
or a host SDK — the whole package is plain objects in and plain objects out,
which is what makes every decision in canvas sync a table test.

## Layout

| Path              | Role                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `src/protocol/`   | The wire contract: versioned envelope, closed vocabulary, and the bounded parser inbound frames come through. |
| `src/reconcile/`  | The pure reconciler — three states in, operations for each side plus a new baseline out.       |
| `src/session/`    | Pairings, the identity mapping, and the walk from a validated frame to one labeled document action. |
| `figma-client/`   | One client of the API: a Figma plugin built through `@glaze/universal-plugin`'s build tooling. |

Subpath exports mirror that split: `.`, `./protocol`, `./reconcile`, `./session`.

## The protocol is not a sync protocol

It speaks in **document** terms — documents, pages, nodes, and a bounded set of
operations — so that a second local client (an editor integration, a CLI, an MCP
server) can arrive without a redesign. Three rules hold it together:

1. **Closed vocabulary.** A client names things; it can never hand over an
   instruction to execute. Same instinct as `AgentProcessHost`, which names an
   agent id rather than accepting a command line.
2. **Versioned from message one**, so a later client negotiates rather than guesses.
3. **Nothing names one client.** If a field would carry a product's name, it
   belongs in that client instead.

`parseClientFrame` is the only supported way to turn bytes into a message. A
loopback socket is reachable by any page the user is visiting, so every frame is
treated like a hostile artifact: bounded length, checked shape, and refusal
returned as data rather than thrown.

## Where the rest of it lives

- **The socket and the gate** — `apps/native/src-tauri/plugins/tauri-plugin-glaze-local-bridge`.
  It binds `127.0.0.1`, refuses any connection without a live pairing code or
  session token, and then relays frames without reading them.
- **The shell capability** — `localBridge` on `ClientHost` (`@repo/product/platform`),
  present only where the shell can bind a socket.
- **The workspace adapter** — `packages/client/product/src/features/canvas-sync`,
  the one place this package's plain objects meet a real document.

## Building the Figma client

```bash
pnpm --filter @repo/canvas-sync build:client
```

Writes `generated/development/` and `generated/public-community/` (git-ignored).
Load `generated/development/figma/manifest.json` from Figma Desktop. The plugin
id is a placeholder until Figma assigns one — the projection reports the artifact
as `unverified` rather than pretending otherwise.

The artifact grants `ws://127.0.0.1:<port>` through **Figma's** `allowedDomains`,
never through `manifest.network.allowedOrigins`. Two gates, two runtimes:
widening the second to satisfy the first would loosen Crystal's own plugin
sandbox for every plugin it runs.

## Testing

`__tests__/` mirrors `src/`. The reconciler's suite is the one that matters —
echo suppression, tolerance, last-write-wins, the fidelity rule, a stale baseline
and a disconnected period are all tables over literals. End-to-end coverage
against a real `WorkspaceDoc` lives with the adapter, in the product package.

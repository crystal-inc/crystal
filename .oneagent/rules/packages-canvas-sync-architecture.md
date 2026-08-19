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
| `src/properties/` | What sync carries, what unit each property is measured in, and how close two readings must be to be the same reading. |
| `src/protocol/`   | The wire contract: versioned envelope, closed vocabulary, and the bounded parser inbound frames come through. |
| `src/observe/`    | The client half of echo suppression: a mirror of the page, patched from change events, compared per property type. |
| `src/reconcile/`  | The pure reconciler — three states in, operations for each side plus a new baseline out.       |
| `src/session/`    | Pairings, the identity mapping, and the walk from a validated frame to one labeled document action. |
| `figma-client/`   | One client of the API: a Figma plugin built through `@glaze/universal-plugin`'s build tooling. |

Subpath exports mirror that split: `.`, `./properties`, `./protocol`, `./observe`,
`./reconcile`, `./session`.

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

The socket is symmetric, so a client validates too. `parseHostFrame` checks shape
and kind for everything and the whole body of `page.write` — the one host frame a
client acts on by writing into the user's document.

## The canvas has to go quiet

Both directions together can feed each other: Crystal writes, the host announces
the change, the client reports the announcement as news, Crystal writes again.
The host cannot help — it reports whether the author was this user or another
user, and a plugin acting for this user is indistinguishable from this user.

Two filters stop it, and neither writes anything into the user's file:

- **The client's mirror** (`src/observe/`) holds the page as it last knew it,
  updated when it reports a value AND when Crystal writes one. A change event
  names the node and the properties that moved but never the value they moved
  from, which is enough: read the node now and compare. Equal is our own echo.
- **The session's baseline** (`src/reconcile/`) is what the two sides have
  agreed on. It moves only when there is nothing left to tell the client —
  advancing it the moment a write is sent would record an agreement one side has
  not heard of, and the client's next report would read as a move back and win.

Comparison is tolerant **per property type**, never by one epsilon. Geometry is
normalized through a transform matrix, so a written `100` reads back as
`99.99999` and exact comparison loops forever; a name has no tolerance at all,
because it is not measured. `src/properties/` is that table, exhaustive in both
directions so a new property must name its type and a new type must state how
close is close enough.

Storing a marker on the node was considered and rejected: plugin data writes
raise change events of their own, so the guard would feed the loop it exists to
stop.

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

`__tests__/` mirrors `src/`. The reconciler's and the mirror's suites are the ones
that matter — echo suppression, tolerance, last-write-wins, the fidelity rule, a
stale baseline, a disconnected period and a genuine edit arriving while a write
is in flight are all tables over literals.

End-to-end coverage against a real `WorkspaceDoc` lives with the adapter, in the
product package, including a soak test that drives edits from both sides and
ends by asserting **quiet** — zero operations and zero frames after the last
input, rather than a state that happens to agree. Convergence is not quiet: an
oscillation converges over and over.

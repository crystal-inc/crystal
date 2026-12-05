---
name: "@crystal/mcp architecture"
description: "Architecture and API docs for @crystal/mcp"
globs: "apps/mcp/**"
applyTo: "apps/mcp/**"
paths:
  - "apps/mcp/**"
---

# Local MCP

The macOS app includes `dist/mcp.mjs` beside its local AI executor and uses the
same Node runtime, which the app installs on first launch. Clients launch
`mcp.mjs --stdio --connection <connection.json>` as a local subprocess. Only MCP
messages are written to stdout. No separate Node installation is required.

The desktop or a stdio helper owns a loopback relay, starting at
`http://127.0.0.1:23589/mcp`. An occupied port is reused only after authenticating
this installation and checking its backend, allowed editor origins and relay
protocol version (`RELAY_PROTOCOL_VERSION` in `src/relayProtocol.ts`, signed
into the health proof). A relay of another or no version — an older helper kept
alive by a long-lived client — counts as a foreign listener. Bump the version
whenever the health, host-bridge or MCP authorization protocol changes. Otherwise
the helper tries successive ports. The selected address is saved in
`connection.json` for stdio clients and returned to the desktop. Both start from
the saved address on restart, even if the initial port is now free. Stdio clients
refresh discovery and authenticate the relay before reconnecting.
Selection and publication share a lock for the installation, including when
separate clients start simultaneously. A running desktop helper can resolve its
connection again if a borrowed relay exits; the editor retries at the new address.
A process closes only the relay it started. The main canvas must be open for
reads/writes.

On startup, production Crystal configures `crystal`; each development app uses
the port shown in its app name, such as `crystal-dev-3011` or `crystal-dev-4211`, regardless of
whether its backend is local or hosted. Registrations never replace another
installation's connection. Installed local clients are:

- Codex: `$CODEX_HOME/config.toml` or `~/.codex/config.toml`.
- Claude Code: `~/.claude.json`, respecting `CLAUDE_CONFIG_DIR`.
- Cursor: `~/.cursor/mcp.json`.

Each entry contains the app's Node runtime command and the stdio arguments. An
entry is recognized by its arguments, so starting the server rewrites the
command when the runtime moved (an app that still shipped Node pointed it into
its bundle). That bundle path, `local-ai/bin/node`, now launches the installed
runtime, so such an entry keeps working until it is rewritten. The
installation key stays in the app's private `mcp/client-token` file and is never
sent as a bearer. Clients verify a fresh challenge and derive a bearer scoped to
one relay lifetime. The guarded transport covers normal requests, background
SSE reconnects and session termination, and refuses redirects.
`connection.json` records the backend, relay, allowed editor origins and exact
installed application path. Other servers and settings are retained. A conflicting `crystal` entry
or an invalid configuration is left unchanged and reported in the app console.
Existing client sessions may need to reload their MCP configuration.
A `crystal` / `crystal-*` entry in Crystal's own shape whose Node command,
launcher or connection file is definitely gone (a deleted app or dev slot) is
removed; an unreadable path counts as present, and every other entry is kept.

While the editor is connected, the helper fetches current tools/instructions
from the shared implementation. A private `catalog.json` snapshot permits
discovery while the editor is closed. Without a snapshot, first setup needs an
editor connection to obtain the catalog. No separate client prompts are authored.

An actual tool call waits for an existing web tab to reconnect. If no editor
connects, it opens the recorded Crystal installation and waits for a workspace.
Writes are sent once; transport failures never cause a replay. Closing stdin or
terminating the client closes its stdio session and any relay it owns.

One call has one budget, wider at each layer outwards (`src/callBudget.ts`):
the relay waits 60 s for the editor, the stdio worker 70 s for the relay and
the reloadable bridge 80 s for its worker. The relay's own answer, which tells
the agent to inspect the document before repeating a write, therefore always
arrives first; an outer timeout says the same rather than a bare transport error.

The relay serves at most 64 MCP sessions. A session with no request in flight
and no open event stream for 15 minutes is closed, and at capacity a new client
takes the slot of the longest-abandoned one; a session with a call in flight is
never closed. A stdio process ends the sessions it opened instead of dropping
them, and a full relay is reported to the agent as such.

The web host connects to its configured relay origin; automatic discovery of
fallback ports in a browser is not yet supported. Native development
authorizes the same dev stack's web origin; a hosted release can set
`VITE_MCP_WEB_ORIGIN` to its deployed editor origin when packaging the app.

The main canvas connects with the current Crystal account through existing
backend host grants. Tools, schemas, instructions and execution come from the
shared app-agent implementation. MCP does not run a separate design agent.

The client adapter uses stdio, and its local relay uses Streamable HTTP. A cloud
client cannot reach this laptop's loopback address directly. No public MCP
endpoint is deployed by this setup.

## Private agent-turn shim

The built-in AI panel uses a separate private stdio shim bundled with the Local
AI helper. Each native Claude Code or Codex agent turn launches it with the
app's Node runtime. A short-lived capability in environment variables
connects it to that turn's Crystal tool host; the token is never put in argv.
Local documents use the helper's loopback endpoint. Hosted device turns relay
tools to the server's scoped turn endpoint, retaining server document authority,
write journal and Undo. Closing or cancelling the turn revokes the capability.
The shim refuses redirects and exposes only that turn's tool catalog.

This path needs no external client registration or installation connection file.
It uses `createMcpServer` and the same tool implementation while the provider CLI
owns the agent loop, system prompt and conversation history. The external relay
and its account/editor discovery lifecycle described above remain independent.

## Development verification

```sh
pnpm --filter @crystal/mcp build
pnpm --filter @crystal/mcp check-types
pnpm --filter @crystal/mcp test
```

Vitest tests in `__tests__` cover relay selection and authentication. The native
transport test launches the distributed executable, exercises HTTP and
the MCP SDK, and uses temporary client profiles, a simulated editor launcher,
and a test host authority. It
does not open a UI or access real user documents or configuration.

`pnpm native:dev` and the native release lifecycle build and package MCP
automatically, hosted development included. The standalone developer entry point keeps
the existing `CRYSTAL_MCP_*` environment settings.

## Working indicators

Relevant document tools start session-owned canvas/page working indicators.
They stay active between calls, including reasoning and work in other services.
As a presentation fallback, indicators hide after 50 seconds without a new Crystal
MCP tool call from the same connection. Every tool call resets that connection's
clock; response chunks do not. Expiry does not cancel calls, close the MCP session,
or affect the internal Crystal agent. New calls can show indicators again.
After inspecting the final results, external agents must call
`complete_node_work` with `{}` to finish all their work in the document, or
supply `pageId` and/or `nodeIds` to finish selected work. An empty page can be
finished with `pageId`. The operation changes presentation only; it does not
edit the design. The internal Crystal agent uses its own automatic turn lifecycle
and is not offered this tool.

Each HTTP MCP initialization has a separate hidden owner. Each stdio process
owns its own downstream HTTP MCP session. Explicit completion and actual session
termination release only that owner's claims; inactivity is not completion.
Clients that pool unrelated chats into one MCP session share that owner, just as
with the Paper-style session model; the server cannot infer separate chats from
identical session traffic. The main agent should finish shared subagent work only
after its subagents are done. Reload an existing MCP connection to receive the
updated initialization instructions and tool catalog.

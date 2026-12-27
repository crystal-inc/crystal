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
same Node runtime, which the app installs on first launch. Agents reach Crystal
the way they reach any local design tool: by its address,
`http://127.0.0.1:23589/mcp` (Streamable HTTP), while Crystal is open. Clients
that take only a local command (Claude's desktop app) launch
`mcp.mjs --stdio --connection <connection.json>` as a subprocess instead; only
MCP messages are written to its stdout. No separate Node installation is required.

An address needs no credentials. The relay admits a request without a bearer
only when it names the relay's own loopback host (`127.0.0.1:<port>` or
`localhost:<port>`, so a DNS-rebinding page is answered 421) and carries no
`Origin` header (so no web page can drive it, 403). That is the same exposure
as other local design tools: any program running as this user on this Mac can
reach it. A request that presents a bearer, the stdio bridge's, must present
the right one.

Each installation starts its relay at its own port, so its address stays put:
production `23589`, dev slot `n` `23590 + n` (`defaultPort`, chosen by the
native shell). The desktop or a stdio helper owns that loopback relay. An occupied port is reused only after authenticating
this installation and checking its backend, allowed editor origins and relay
protocol version (`RELAY_PROTOCOL_VERSION` in `src/relayProtocol.ts`, signed
into the health proof). A relay of another or no version, an older helper kept
alive by a long-lived client, counts as a foreign listener. Bump the version
whenever the health, host-bridge or MCP authorization protocol changes. Otherwise
the helper tries successive ports, skipping the other installations' own
addresses (`23589` to `23653`). The selected address is saved in
`connection.json` for stdio clients and returned to the desktop. A desktop start
keeps a moved address only while this installation's relay still serves there,
and otherwise goes back to its own; a stdio client that has to move the relay
while Crystal is closed updates only the HTTP entries. The desktop's
start is answered before any client file is touched. Stdio clients
refresh discovery and authenticate the relay before reconnecting.
Selection and publication share a lock for the installation, including when
separate clients start simultaneously. A running desktop helper can resolve its
connection again if a borrowed relay exits; the editor retries at the new address.
A process closes only the relay it started, with one exception: a desktop start
that finds this installation's own relay at its address with other settings (a
stdio bridge started it with another backend or other editor origins, or under
the relay protocol of the build before an update) asks it to give the address
back (`POST /relay/yield`, a bearer derived from the installation key and that
relay's id). Only a stdio bridge's relay that has no editor registered agrees;
it closes, the desktop binds the address, and an agent connected by address is
answered 404 on its next request and initializes again with the desktop's relay.
The bridge borrows the desktop's relay from then on. A foreign listener, another
installation, a desktop's relay or one holding an editor keeps its address, and
the endpoint needs no protocol version. A relay without it (builds before it)
answers 404; when that relay is older (another protocol or other settings) and
the process listening there is a stdio bridge's worker staged for this
installation's connection file (`<tmp>/crystal-mcp-worker-*/mcp-worker.mjs
<connection.json>`, the form of every build with fixed addresses), the desktop
ends it with SIGTERM (`src/retireOlderWorker.ts`): it closes its sessions and
relay as when its client quits, and its bridge starts a worker of the installed
build on its next request, which borrows the desktop's relay. The bridge
process itself, which the agent app talks to, is never ended.

A desktop that still cannot bind its own address serves on another port, and
publishes it in `connection.json` for stdio clients. While this
installation's own relay holds the address (one too old to end, or serving an
editor), agent apps keep the address: a running agent keeps the address it
started with, so moving them would strand it on a port nobody else uses. Only
a listener that is not this installation's moves them, as before. Either way
the desktop takes its address back as soon as it can, without a restart
(`claimLocalAddress`, tried every 2 s and on every `resolve`, since nothing
announces a port's release): it binds there, republishes discovery, closes
the relay it used meanwhile so its editor resolves again, and moves agent apps
back. A stdio bridge's error tells
"no relay reachable" apart from "relay running, no signed-in Crystal", and its
worker's stderr goes to the client's log for the server.
Crystal must be open and signed in
for reads/writes; no file needs to be open (see the `@repo/product` README, "MCP
tools the editor runs itself").

A signed-in app is one Crystal host on its relay. The host's local admission
(`authorize-local-host`) names the account, its session and its library, never
a file: which file is open is the host's runtime state, so a file opening or
closing changes neither the host nor any agent's session. The host then posts
`/host/tools-changed` and the relay tells agents to list the tools again, as
it does when a host registers.

Crystal adds itself to an agent app only when the user chooses to, once per
device, in the device setup (the last step of onboarding, or on its own after
sign-in; see the `@repo/product` README). The choice is the app's file
`mcp/client-setup.json`, so every account on this Mac shares it and each dev
slot has its own. An automatic choice adds Crystal to the clients it names, once, when it is
applied; `manual` and `later` add nothing. A start only keeps entries already
there working and adds none, so an entry the user removes from an app stays
removed. Production uses the
name `crystal`; each development app uses the port shown in its app name, such
as `crystal-dev-3011` or `crystal-dev-4211`, regardless of whether its backend
is local or hosted. Registrations never replace another installation's
connection. An app counts as installed by its bundle in `/Applications` or
`~/Applications`, or by its command found on `PATH` or in the usual install
places (Homebrew, `~/.local/bin`, npm/pnpm/bun globals, nvm, fnm, volta, asdf,
mise), never by a configuration folder alone; a command name other programs
share (`goose`, `kilo`, `pi`) counts only beside the agent's own folder. The
clients and the entry
each gets:

- Claude Code: `~/.claude.json` (respecting `CLAUDE_CONFIG_DIR`), `{ "type": "http", "url" }`.
- Codex: `$CODEX_HOME/config.toml` or `~/.codex/config.toml`, `url`.
- Grok Build, formerly Cursor (its desktop app): `~/.cursor/mcp.json`, `{ "url" }`.
- Claude (desktop): `~/Library/Application Support/Claude/claude_desktop_config.json`,
  the stdio bridge through the app bundle's `local-ai/bin/node`, a launcher for the
  Node runtime that build installs, so it survives Node updates.
- VS Code: `~/Library/Application Support/Code/User/mcp.json`, `servers` / `{ "type": "http", "url" }`.
- Gemini CLI: `~/.gemini/settings.json`, `{ "httpUrl" }`.
- Windsurf: `~/.codeium/windsurf/mcp_config.json`, `{ "serverUrl" }`.
- Antigravity (found by `~/.gemini/antigravity`): `~/.gemini/config/mcp_config.json`, the one file
  its IDE and CLI read (their older per-product files are no longer read), `{ "serverUrl" }`.
- Kiro: `~/.kiro/settings/mcp.json`, `{ "url" }`.
- Copilot CLI: `$COPILOT_HOME/mcp-config.json` or `~/.copilot/mcp-config.json`,
  `{ "type": "http", "url", "tools": ["*"] }` (what `copilot mcp add --transport http` writes).
- Cline: `~/.cline/data/settings/cline_mcp_settings.json` (Cline 4's extension and CLI), or the
  older extension's file in VS Code's `globalStorage/saoudrizwan.claude-dev/settings/` when only
  that one is there, `{ "type": "streamableHttp", "url" }`.
- opencode: `~/.config/opencode/opencode.jsonc` (an older `opencode.json` where only that one
  exists), under `mcp` (or `mcp.servers` where the file already nests them there),
  `{ "type": "remote", "url" }` (what `opencode mcp add --url` writes).
- Mistral Vibe: `$VIBE_HOME/config.toml` or `~/.vibe/config.toml`, one `[[mcp_servers]]` element
  `name`, `url`, `transport = "streamable-http"`. `vibe mcp add` also adds an OAuth table and
  starts a sign-in; the relay takes no credentials, so Crystal's element has none.
- Muse Code: `~/.config/muse/settings.json`, `mcp_servers` (or `mcpServers` where the file uses
  only that) / `{ "transport": "streamable_http", "url" }`, with the `"schema_version": 1` Muse
  needs to start written where missing.
- Grok Build CLI: `$GROK_HOME/config.toml` or `~/.grok/config.toml`, `[mcp_servers.crystal]` / `url`. Grok also reads Claude
  Code's and Cursor's servers, so either one alone reaches it as well.
- Qwen Code: `$QWEN_HOME/settings.json` or `~/.qwen/settings.json`, `{ "httpUrl" }` (what
  `qwen mcp add --transport http` writes).
- Zed: `~/.config/zed/settings.json`, `context_servers` / `{ "url" }`.

The remaining definitions in `src/clientCatalog.ts` describe each application's user-level
file and entry format. Auggie, DimCode, Junie, Kimchi, MiniMax Code, Nova and Qoder CLI
use JSON. Crow CLI initializes its own YAML configuration before Crystal adds a server.
Poolside nests its HTTP endpoint under `transport`. Autohand keeps a named list in its
active JSON, YAML or TOML file. siGit uses a TOML array of tables. Stakpak prefers TOML
and also reads an existing JSON file. The shell checks only a choice's shape, and an older
relay ignores clients it does not know.

JSON files may hold comments and trailing commas (JSONC), YAML (Goose, Hermes) its comments; an
edit keeps them and every other setting, and is checked to change nothing but this
installation's entry before it is written. TOML clients keep each server as its own table
(Codex, Grok Build, Maki) or as a self-naming array element (Mistral Vibe, Reasonix).

Apps that run on another client's configuration get Crystal through it, and the
inspection names them when their bundle is in `/Applications` or
`~/Applications`: Conductor on Claude Code's and Codex's, and the Codex app on
Codex's.

The native control pipe answers `inspect-clients` (each client: installed, the
apps that run on it, and `configured` / `outdated` / `absent` / `conflict` /
`failed` for this installation's entry) and `configure-clients` (write the entry
into the listed clients). An isolated start (`configureClients: false`, E2E)
answers neither.

For an installed client that still needs setup, inspection can return a manual
example. The same writer used by automatic setup renders a blank configuration
with the selected client's server key, file format and transport. Only the path
and the generated example reach the UI. Existing settings and credentials stay
in the helper. The picker also offers CLI commands for common apps and a generic
HTTP example for **Other**.

Under this
installation's name, a loopback Crystal address or the stdio bridge to this
installation's connection is ours; every start moves such an entry to how this
installation is reached now (an older build's bridge by path, a moved port) and
keeps every other field the user set on it (`enabled = false`, timeouts,
headers). Startup also restores the installed bridge if an older worker saved
its temporary script with Crystal's managed runtime and this installation's
exact connection path and arguments. During a relay move or discovery takeover,
both the desktop and the worker update only existing HTTP entries. Stdio clients
keep their launch commands and read the new address from `connection.json`.
A configuration kept as a symlink is written where it points, and
keeps its permissions. The
installation key stays in the app's private `mcp/client-token` file and is never
sent as a bearer. Stdio clients verify a fresh challenge and derive a bearer scoped to
one relay lifetime. The guarded transport covers normal requests, background
SSE reconnects and session termination, and refuses redirects.
`connection.json` records the backend, relay, allowed editor origins and exact
installed application path. Other servers and settings are retained. A conflicting `crystal` entry
or a configuration Crystal cannot parse is left unchanged and reported to the setup.
Existing client sessions may need to reload their MCP configuration.
A `crystal` / `crystal-*` entry in Crystal's own shape whose Node command,
launcher or connection file is definitely gone (a deleted app or dev slot) is
removed; an unreadable path counts as present, and every other entry is kept.

An agent connected by address follows the editor: when the user opens another
file or signs in again it goes on with that one, and when an editor connects
after the agent listed tools the relay tells it the tool list changed. A
session through the stdio bridge stays bound to the account and library of its
first call, and asks for a new session when they change; opening or closing a
file changes neither.

While the editor is connected, the helper fetches current tools/instructions
from the shared implementation. A private `catalog.json` snapshot permits
discovery while the editor is closed. Without a snapshot, first setup needs an
editor connection to obtain the catalog. No separate client prompts are authored.

An actual tool call waits for an existing web tab to reconnect. Through the
stdio bridge, if no editor connects, it opens the recorded Crystal installation
and waits for it to connect; an agent connected by address needs Crystal open
and signed in.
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

## Files an agent brings in

An `edit` call's `asset` op names a file or folder on this Mac (`path`) or a
URL (`url`). The design tools may run on a server, which cannot reach this
disk, so the connection the agent called through reads it here
(`src/localAssets.ts`) and sends the bytes inside the call as the op's `files`
(`@repo/api-contracts/mcp-host/local-assets`): a copy, with the source kept only
as provenance. Reading is opt-in per connection (`createMcpServer`'s
`localAssets`): the relay, the stdio bridges and the Local AI helper's turn
endpoint opt in; the server's hosted turn endpoint never does, so it never
reads its own disk for an agent.

What may be read:

- `path` is absolute and, after following links, lies inside the directories
  the agent's client declares as its MCP roots.
- **When the client declares no roots, the whole home directory is readable**
  (images, SVGs and fonts only, secret-looking names skipped, as below). Many
  agent apps declare none, so this is the bound they get. The helper's turn
  endpoint is always bounded by the home directory: its CLI runs in a helper
  directory, so its roots say nothing.
- A file is read only when its extension is an image, SVG or font
  (png, jpg, gif, webp, avif, svg, ttf, otf, woff, woff2) and its bytes are
  that kind too, so a renamed secrets file is refused and never sent. It must
  be a regular file, which is asked of the opened file: a named pipe is refused
  at once rather than waited on.
- A folder brings the matching files directly in it, never hidden or
  secret-looking names (`.env`, `*.pem`, `id_rsa`, `credentials`, …), and is
  refused whole when one of them links outside the roots.
- Sizes, not counts, bound an import: at most 8 MiB a file, and one edit call
  with its files (as base64) at most the 16 MiB the relay's host bridge
  carries, less a 64 KiB envelope (`LOCAL_ASSET_LIMITS.maxCallBytes`). Every
  later hop takes at least that: the relay's own MCP transport (raised from
  the SDK's 4 MiB default, for calls a stdio bridge already filled), the
  editor's call to the server (17 MiB), the Local AI helper's control pipe
  (128 MiB) and the document write (32 MiB of images). Past the budget the call
  is refused with how much the edit has left, telling the agent to bring the
  rest in another edit. A `url` is fetched here (http/https, 20 s, 8 MiB) and
  typed by its bytes.

An op that already carries `files`, and every other call, passes through
unchanged.

An op this connection cannot read (no such file, one the system refuses to
open, outside the roots, not an asset, a failed download, past the call's
budget) does not sink the edit when the tools take it: the op travels with
`unread` (why, in a sentence that says what to do; a system error is named by
the file alone, never by its full path) instead of `files`, and the tools skip
that op and the ops built on it, listing it in the result, while the rest lands. Whether they take it is read
from the `edit` schema the agent was last shown (`unread` declared on the asset
op); tools from before it get the old answer, the whole call refused with the
same reason. The folder rule itself is unchanged.

## Result sizes

The design tools never refuse a result for size: a large `read`, `grep` or
`inspect` result comes in pages (`next.offset`), 40 kB each by default, which
fits every client's tool-result limit. `tools/list` declares
`_meta["anthropic/maxResultSizeChars"]: 200000` on those three tools
(`src/resultSizes.ts`), so Claude Code keeps a larger page an agent asks for
(`read` `maxChars`, up to 200,000) in context instead of writing it to a file.
Other clients ignore the key. The relay never widens a call itself: `maxChars`
also widens how many siblings a read window expands.

## Private agent-turn shim

The built-in AI panel uses a separate private stdio shim bundled with the Local
AI helper. Each native Claude Code or Codex agent session gets one stdio entry:
the shim command, a `CRYSTAL_MCP_SESSION` session id and a `CRYSTAL_MCP_SOCKET`
Unix socket in an owner-only (0700) helper directory. The entry holds no secret
and stays the same across restarts, so an agent that keeps its tool list across
turns keeps working. The shim is a byte pipe to the helper's session host, which
routes each call to the conversation's current turn (`turn-ended` between
turns). Local documents run in the helper. Hosted device turns relay tools to the
server's scoped turn endpoint, retaining server document authority, write
journal and Undo. Cancelling a turn aborts its in-flight calls and ends its tool
binding. Any process of the same macOS user can reach an open session, the same
exposure as the external relay.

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

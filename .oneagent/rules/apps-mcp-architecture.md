---
name: "@crystal/mcp architecture"
description: "Architecture and API docs for @crystal/mcp"
globs: "apps/mcp/**"
applyTo: "apps/mcp/**"
---

# Local MCP

The macOS app includes `dist/mcp.mjs` beside its local AI executor and uses the
same bundled Node executable. Clients launch `mcp.mjs --stdio --connection
<connection.json>` as a local subprocess. Only MCP messages are written to
stdout. No separate Node installation is required.

The desktop or a stdio helper owns the loopback relay at
`http://127.0.0.1:7318/mcp`. Other clients reuse the authenticated relay. A process
closes only the relay it started. The main canvas must be open for reads/writes.

On startup, Crystal configures the `crystal` server for installed local clients:

- Codex: `$CODEX_HOME/config.toml` or `~/.codex/config.toml`.
- Claude Code: `~/.claude.json`, respecting `CLAUDE_CONFIG_DIR`.
- Cursor: `~/.cursor/mcp.json`.

Each entry contains the bundled Node command and the stdio arguments. The
relay bearer credential stays in the app's private `mcp/client-token` file;
`connection.json` records the backend, relay, allowed editor origins and exact
installed application path. Other servers and settings are retained. A conflicting `crystal` entry
or an invalid configuration is left unchanged and reported in the app console.
Existing client sessions may need to reload their MCP configuration.

While the editor is connected, the helper fetches current tools/instructions
from the shared implementation. A private `catalog.json` snapshot permits
discovery while the editor is closed. Without a snapshot, first setup needs an
editor connection to obtain the catalog. No separate client prompts are authored.

An actual tool call waits for an existing web tab to reconnect. If no editor
connects, it opens the recorded Crystal installation and waits for a workspace.
Writes are sent once; transport failures never cause a replay. Closing stdin or
terminating the client closes its stdio session and any relay it owns.

The web host automatically connects to the local relay. Native development
authorizes the same dev stack's web origin; a hosted release can set
`VITE_MCP_WEB_ORIGIN` to its deployed editor origin when packaging the app.

The main canvas connects with the current Crystal account through existing
backend host grants. Tools, schemas, instructions and execution come from the
shared app-agent implementation. MCP does not run a separate design agent.

The client adapter uses stdio, and its local relay uses Streamable HTTP. A cloud
client cannot reach this laptop's loopback address directly. No public MCP
endpoint is deployed by this setup.

## Development verification

```sh
pnpm --filter @crystal/mcp build
pnpm --filter @crystal/mcp check-types
pnpm --filter @crystal/mcp verify:io
```

The input/output check launches the distributed executable, exercises HTTP and
the MCP SDK, and uses temporary client profiles, a simulated editor launcher,
and a test host authority. It
does not open a UI or access real user documents or configuration.

`pnpm native:dev` and the native release lifecycle build and package MCP
automatically. Hosted development with `VITE_NATIVE_LOCAL_AI=false` omits the
bundled Node runtime and local MCP. The standalone developer entry point keeps
the existing `CRYSTAL_MCP_*` environment settings.

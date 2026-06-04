# desktop

Electron wrapper for the web app. Uses `electron-vite` for builds. No custom logic — renders `apps/web` in a native window.

## Development

```bash
pnpm desktop:dev    # from monorepo root
pnpm dev            # from this directory
```

## Build

```bash
pnpm build:mac
pnpm build:win
pnpm build:linux
```

## ACP — Agent Client Protocol (Task 8)

The desktop app can drive the editor with an external coding-agent CLI (Claude
Code / Gemini CLI) over ACP. The app is the ACP **client**: it spawns the CLI as
the **agent**, and the CLI gets the editor's design tools by connecting its MCP
client to our `@repo/ai-mcp` HTTP server.

### Architecture (renderer ⇄ main split)

```
renderer (apps/web)                         main (apps/desktop)
─────────────────────                       ───────────────────
ACPChatTransport            ── acp:spawn ─►  acpProcess.ts  ── child_process.spawn ─► agent CLI
  (ClientSideConnection,    ◄─ acp:data ──     (pipes stdio)                            (stdin/stdout)
   mapUpdate, permission)   ── acp:write ─►
                            ── acp:kill ──►
                            ◄─ acp:close ──
  getMcpConfig()            ── acp:mcp-config ► acpMcp.ts  ── startMcpHttpServer ─► /mcp (Hono + WS)
                                                                                      ▲
agent CLI's MCP client ───────────────────── http://127.0.0.1:7600/mcp (Bearer) ─────┘
```

The subprocess can only be spawned in the **main** process (the renderer has no
`child_process`). Main is a dumb pipe: it spawns the CLI and forwards its stdio
bytes over IPC. ALL ACP protocol logic (the `ClientSideConnection`, the
`SessionUpdate → UIMessageChunk` mapping, the permission queue) lives in the
**renderer**, reusing the framework-neutral `@repo/ai/features/llm/acp` pieces.

### What's tested in-process (no Electron, no subprocess, no CLI)

- **`@repo/ai/features/llm/acp`** (submodule) — `mapUpdate` (exhaustive over
  `SessionUpdate` kinds), the `createAgentProcess` stdio→Web-stream adapter (fake
  child), the `ACPChatTransport` (fake ACP connection — asserts `newSession` gets
  our MCP HTTP url + bearer, system-prompt prepend, session-update → chunk flow,
  abort, error), and the permission queue (request → pending → resolve/timeout).
- **apps/web** — `AcpPermissionModal` DOM test (queue → modal → respond resolves).
- Renderer transport selection + the IPC seam (`acpTransport.ts`,
  `acpPermission.ts`, the `AcpBridge` contract) typecheck cleanly.

### Live wiring — manual final step (not yet automated/tested)

The end-to-end live path needs three things the in-process tests deliberately do
NOT exercise. To run it for real:

1. **Add `@repo/ai-mcp` as a desktop dependency** and `pnpm install` (from the
   repo root). `apps/desktop/src/main/acp/acpMcp.ts` imports
   `@repo/ai-mcp/server` via a runtime-computed specifier so `tsc` doesn't
   resolve it until the dep is declared. (`@repo/ai-mcp/src/server.ts` uses
   `.ts`-extension imports — electron-vite bundles them at runtime, but the
   desktop `tsc` config would reject them if imported statically.)
2. **Run the MCP server + connect the editor link.** `startAcpMcpServer()` is
   already called from `main/index.ts` on app-ready. The live editor must connect
   into its editor-link WebSocket (`/ws`) and register with the bearer token so
   the agent's tool calls fan out to the real scene (the renderer side of that WS
   link is the remaining wiring — see `@repo/ai-mcp` `executorHost`).
3. **Install an agent CLI** (`npm i -g @anthropic-ai/claude-code`), pick the
   "Claude Code (ACP)" provider in AI-chat settings (only shown in the Electron
   build), and send a message. The transport spawns the CLI, hands it the MCP
   url+token, and streams its updates back into the chat.

> Two pre-existing desktop `tsc` errors (`@repo/ai/vite` `.ts`-extension import;
> a vite7/8 plugin-type mismatch in `electron.vite.config.ts`) are unrelated to
> ACP and predate this task — the ACP main/preload code itself is typecheck-clean.

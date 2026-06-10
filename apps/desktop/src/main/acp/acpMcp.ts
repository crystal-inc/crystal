import { randomBytes } from 'node:crypto'
import { ipcMain } from 'electron'

/**
 * MCP HTTP server lifecycle (Electron MAIN process).
 *
 * ACP agents get the editor's design tools by connecting their MCP client to OUR
 * `@repo/ai-mcp` HTTP server (`/mcp`, bearer-authed). The server must run in MAIN
 * (it's a Node `http.Server` + `ws`). The live editor (renderer) connects into
 * its editor-link WebSocket and EXECUTES the tools against the live scene; the
 * agent's tool calls fan out over that link.
 *
 * The renderer asks for the live url+token via the `acp:mcp-config` IPC channel
 * (the `AcpBridge.getMcpConfig` contract). The token is a per-launch random
 * secret — never hardcoded, never logged.
 *
 * NOTE: `@repo/ai-mcp/server` is imported DYNAMICALLY via a runtime-computed
 * specifier so the desktop `tsc` type-check does not try to resolve the package
 * (it isn't a declared desktop dependency yet — see the apps/desktop README "ACP
 * — live wiring" section for the manual final step) NOR traverse its internal
 * `.ts`-extension import chain. At runtime electron-vite bundles it normally once
 * `@repo/ai-mcp` is added as a desktop dependency.
 */

const MCP_PORT = 7600
const MCP_NAME = 'open-glaze'

interface McpHttpServerLike {
  close: () => Promise<void>
}

let server: McpHttpServerLike | null = null
let token: string | null = null

export async function startAcpMcpServer(): Promise<void> {
  if (server) return
  token = randomBytes(24).toString('hex')

  // Runtime-computed specifier: keeps tsc from resolving the package (not a
  // declared desktop dep yet) and from traversing its `.ts`-extension chain.
  const specifier = ['@repo', 'ai-mcp', 'server'].join('/')
  const mod = (await import(/* @vite-ignore */ specifier)) as {
    startMcpHttpServer: (opts: {
      port: number
      token: string
    }) => Promise<McpHttpServerLike>
  }
  server = await mod.startMcpHttpServer({ port: MCP_PORT, token })

  ipcMain.handle('acp:mcp-config', () => ({
    url: `http://127.0.0.1:${MCP_PORT}/mcp`,
    token,
    name: MCP_NAME,
  }))
}

export async function stopAcpMcpServer(): Promise<void> {
  if (!server) return
  try {
    await server.close()
  } finally {
    server = null
    token = null
  }
}

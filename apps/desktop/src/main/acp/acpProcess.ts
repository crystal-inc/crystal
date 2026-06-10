import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { ipcMain, type WebContents } from 'electron'

/**
 * ACP subprocess host (Electron MAIN process).
 *
 * ACP requires spawning an external coding-agent CLI (Claude Code / Gemini CLI)
 * as a subprocess — only possible here in MAIN (the renderer has no
 * `child_process`). MAIN owns the subprocess and PIPES its stdio bytes to the
 * renderer over IPC; the renderer owns the ACP `ClientSideConnection` and all
 * protocol logic (reusing the framework-neutral `@repo/ai/features/llm/acp`
 * pieces). MAIN stays a dumb pipe.
 *
 * IPC protocol (channel names mirror the `AcpBridge` contract in
 * apps/web/src/shared/types/acpIpc.ts):
 *   renderer → main:
 *     'acp:spawn'  { spawnId, command, args, cwd }   — start a subprocess
 *     'acp:write'  { spawnId, bytes: number[] }       — write to stdin
 *     'acp:kill'   { spawnId }                          — kill it
 *   main → renderer (on the spawning WebContents):
 *     'acp:data'   { spawnId, bytes: number[] }       — stdout chunk
 *     'acp:close'  { spawnId, unexpected }            — process exited
 *
 * Each renderer-side `window.acp.spawn(...)` allocates a `spawnId` and wires the
 * matching listeners; this host keys live processes by that id.
 */

interface LiveProcess {
  child: ChildProcessWithoutNullStreams
  webContents: WebContents
  killing: boolean
}

const live = new Map<string, LiveProcess>()

export function installAcpProcessHost(): void {
  ipcMain.on(
    'acp:spawn',
    (
      event,
      payload: { spawnId: string; command: string; args: string[]; cwd?: string },
    ) => {
      const { spawnId, command, args, cwd } = payload
      let child: ChildProcessWithoutNullStreams
      try {
        child = spawn(command, args, {
          cwd: cwd && cwd !== '.' ? cwd : process.cwd(),
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      } catch (err) {
        event.sender.send('acp:close', { spawnId, unexpected: true })
        console.error('[ACP main] spawn failed', err)
        return
      }

      const entry: LiveProcess = { child, webContents: event.sender, killing: false }
      live.set(spawnId, entry)

      child.stdout.on('data', (chunk: Buffer) => {
        if (entry.webContents.isDestroyed()) return
        entry.webContents.send('acp:data', { spawnId, bytes: Array.from(chunk) })
      })
      child.stderr.on('data', (chunk: Buffer) => {
        console.error(`[ACP ${spawnId}]`, chunk.toString('utf8'))
      })
      const onExit = (): void => {
        const unexpected = !entry.killing
        live.delete(spawnId)
        if (!entry.webContents.isDestroyed()) {
          entry.webContents.send('acp:close', { spawnId, unexpected })
        }
      }
      child.on('close', onExit)
      child.on('error', (err) => {
        console.error('[ACP main] process error', err)
        onExit()
      })
    },
  )

  ipcMain.on('acp:write', (_event, payload: { spawnId: string; bytes: number[] }) => {
    const entry = live.get(payload.spawnId)
    if (!entry) return
    entry.child.stdin.write(Buffer.from(payload.bytes))
  })

  ipcMain.on('acp:kill', (_event, payload: { spawnId: string }) => {
    const entry = live.get(payload.spawnId)
    if (!entry) return
    entry.killing = true
    entry.child.kill()
  })
}

/** Kill every live ACP subprocess (called on app quit). */
export function killAllAcpProcesses(): void {
  for (const entry of live.values()) {
    entry.killing = true
    entry.child.kill()
  }
  live.clear()
}

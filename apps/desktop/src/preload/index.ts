import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Custom APIs for renderer
const api = {}

/**
 * ACP bridge (Task 8). Exposes `window.acp` matching the `AcpBridge` contract in
 * apps/web/src/shared/types/acpIpc.ts. Each `spawn()` allocates a `spawnId` and
 * wires the renderer-facing channel to the main-process ACP host's IPC channels
 * (`acp:spawn` / `acp:write` / `acp:kill` ⇄ `acp:data` / `acp:close`).
 */
let acpSeq = 0

const acp = {
  spawn(request: { id: string; command: string; args: string[]; cwd?: string }) {
    const spawnId = `acp-${++acpSeq}-${Date.now()}`
    ipcRenderer.send('acp:spawn', {
      spawnId,
      command: request.command,
      args: request.args,
      cwd: request.cwd
    })

    const dataSubs = new Set<(bytes: Uint8Array) => void>()
    const closeSubs = new Set<(info: { unexpected: boolean }) => void>()

    const onData = (_e: unknown, payload: { spawnId: string; bytes: number[] }): void => {
      if (payload.spawnId !== spawnId) return
      const bytes = Uint8Array.from(payload.bytes)
      for (const cb of dataSubs) cb(bytes)
    }
    const onClose = (
      _e: unknown,
      payload: { spawnId: string; unexpected: boolean }
    ): void => {
      if (payload.spawnId !== spawnId) return
      for (const cb of closeSubs) cb({ unexpected: payload.unexpected })
    }
    ipcRenderer.on('acp:data', onData)
    ipcRenderer.on('acp:close', onClose)

    return {
      write(bytes: Uint8Array): void {
        ipcRenderer.send('acp:write', { spawnId, bytes: Array.from(bytes) })
      },
      onData(cb: (bytes: Uint8Array) => void): () => void {
        dataSubs.add(cb)
        return () => dataSubs.delete(cb)
      },
      onClose(cb: (info: { unexpected: boolean }) => void): () => void {
        closeSubs.add(cb)
        return () => closeSubs.delete(cb)
      },
      kill(): void {
        ipcRenderer.send('acp:kill', { spawnId })
        ipcRenderer.removeListener('acp:data', onData)
        ipcRenderer.removeListener('acp:close', onClose)
      }
    }
  },
  getMcpConfig(): Promise<{ url: string; token: string; name: string }> {
    return ipcRenderer.invoke('acp:mcp-config')
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('acp', acp)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
  // @ts-ignore (define in dts)
  window.acp = acp
}

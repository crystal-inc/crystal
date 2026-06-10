import { app, shell, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { installAcpProcessHost, killAllAcpProcesses } from './acp/acpProcess'
import { startAcpMcpServer, stopAcpMcpServer } from './acp/acpMcp'

function createWindow(): void {
  // Create the browser window.
  const isMac = process.platform === 'darwin'

  const mainWindow = new BrowserWindow({
    ...(isMac ? { titleBarStyle: 'hiddenInset' } : {}),
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: !isMac,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
nativeTheme.themeSource = 'light'

app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  // ACP (Task 8): host the agent-CLI subprocess pipe + the MCP HTTP server the
  // agent connects its tools to. The MCP server start is async (best-effort —
  // failure leaves direct-API chat unaffected).
  installAcpProcessHost()
  void startAcpMcpServer().catch((err) => {
    console.error('[desktop] ACP MCP server failed to start', err)
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Single-window design tool: closing the window quits the app on every platform
// (including macOS, where the boilerplate default would otherwise keep the
// process alive in the dock with no window — making it look like it "stays open").
app.on('window-all-closed', () => {
  console.log('[desktop] window-all-closed → app.quit()')
  app.quit()
})

// Backstop EVERY quit path (window close AND Cmd+Q): a busy renderer (mid AI run /
// an in-flight animation loop) can stall Electron's graceful shutdown in dev. Once
// quit begins, GUARANTEE termination with a short hard-exit (no `.unref()` → the
// timer is certain to fire and kill the process even if graceful quit is stuck).
app.on('before-quit', () => {
  console.log('[desktop] before-quit → 600ms hard-exit backstop')
  killAllAcpProcesses()
  void stopAcpMcpServer()
  setTimeout(() => {
    console.log('[desktop] hard-exit')
    app.exit(0)
  }, 600)
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.

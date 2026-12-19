import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, Notification, shell } from 'electron'
import { closeSocketsFor, registerTcpBridge } from './tcp'
import { registerDeviceHandlers } from './devices'

const PROTOCOL = 'meshcore'
const isDev = !app.isPackaged && !!process.env['ELECTRON_RENDERER_URL']

// Web Bluetooth is still behind this switch on Linux builds of Chromium.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-experimental-web-platform-features')

if (process.defaultApp && process.argv[1]) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [join(process.cwd(), process.argv[1])])
} else {
  app.setAsDefaultProtocolClient(PROTOCOL)
}

let mainWindow: BrowserWindow | null = null
let pendingDeepLink: string | null = findDeepLink(process.argv)

function findDeepLink(argv: string[]): string | null {
  return argv.find((a) => a.startsWith(`${PROTOCOL}://`)) ?? null
}

function deliverDeepLink(url: string) {
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('deeplink', url)
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  } else {
    pendingDeepLink = url
  }
}

function focusWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** Urgent notifications still on screen, by conversation: a newer one replaces the last, and opening the chat closes it. */
const alerts = new Map<string, Notification>()

function alertIcon() {
  const file = 'emergency-192.png'
  return nativeImage.createFromPath(isDev ? join(app.getAppPath(), 'src/renderer/public', file) : join(__dirname, '../renderer', file))
}

/**
 * An emergency channel message. Critical urgency lets it through Do Not Disturb on Linux desktops, and it stays until
 * dismissed (Linux and Windows). It always makes a sound, whatever the app's sound setting.
 */
function showAlert(a: unknown) {
  if (!isAlert(a) || !Notification.isSupported()) return
  alerts.get(a.conv)?.close()
  const n = new Notification({ title: a.title, body: a.body, icon: alertIcon(), urgency: 'critical', timeoutType: 'never', silent: false })
  n.on('click', () => {
    focusWindow()
    mainWindow?.webContents.send('alert:click', a.conv)
  })
  n.on('close', () => {
    if (alerts.get(a.conv) === n) alerts.delete(a.conv)
  })
  // Held here too, so it isn't garbage collected while on screen and its click still works.
  alerts.set(a.conv, n)
  n.show()
}

function isAlert(a: unknown): a is { title: string; body: string; conv: string } {
  if (typeof a !== 'object' || a === null) return false
  const { title, body, conv } = a as Record<string, unknown>
  return typeof title === 'string' && typeof body === 'string' && typeof conv === 'string'
}

function isSafeExternal(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'MeshCore Manager',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202326' : '#fafafa',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  })

  registerDeviceHandlers(mainWindow)

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingDeepLink) {
      mainWindow?.webContents.send('deeplink', pendingDeepLink)
      pendingDeepLink = null
    }
  })

  // Links in messages open in the system browser; the app itself never navigates away.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternal(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const current = mainWindow?.webContents.getURL()
    if (url !== current) {
      e.preventDefault()
      if (isSafeExternal(url)) void shell.openExternal(url)
    }
  })

  const wc = mainWindow.webContents
  mainWindow.on('closed', () => {
    closeSocketsFor(wc)
    mainWindow = null
  })

  if (isDev) void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']!)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

/**
 * The app was called MeshCore Desktop, and Electron names the data folder after the app. Move the old folder so
 * history and settings carry over. Runs before anything writes to the folder (the single-instance lock is the
 * first). Electron has already created the new folder by then, empty, so empty counts as unused.
 */
function moveOldData(): void {
  const current = app.getPath('userData')
  const old = join(app.getPath('appData'), 'MeshCore Desktop')
  const unused = !existsSync(current) || readdirSync(current).length === 0
  if (current === old || !unused || !existsSync(old)) return
  try {
    if (existsSync(current)) rmdirSync(current)
    renameSync(old, current)
  } catch (e) {
    console.warn('Could not move the old data folder, using it where it is', e)
    app.setPath('userData', old)
  }
}
moveOldData()

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const link = findDeepLink(argv)
    if (link) deliverDeepLink(link)
    else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  app.on('open-url', (e, url) => {
    e.preventDefault()
    deliverDeepLink(url)
  })

  void app.whenReady().then(() => {
    registerTcpBridge()

    ipcMain.handle('app:info', () => ({
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
    }))
    ipcMain.on('app:badge', (_e, count: unknown) => {
      if (typeof count === 'number') app.setBadgeCount(Math.max(0, Math.floor(count)))
    })
    ipcMain.on('app:open-external', (_e, url: unknown) => {
      if (typeof url === 'string' && isSafeExternal(url)) void shell.openExternal(url)
    })
    ipcMain.on('app:theme', (_e, theme: unknown) => {
      if (theme === 'light' || theme === 'dark' || theme === 'system') nativeTheme.themeSource = theme
    })
    ipcMain.on('app:focus', focusWindow)
    ipcMain.on('app:alert', (_e, a: unknown) => showAlert(a))
    ipcMain.on('app:alert-close', (_e, conv: unknown) => {
      if (typeof conv !== 'string') return
      alerts.get(conv)?.close()
      alerts.delete(conv)
    })

    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

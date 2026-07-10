const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme, Tray, Menu, Notification } = require('electron')
const path = require('path')
const si = require('systeminformation')
const fs = require('fs')
const os = require('os')
const { execSync, exec } = require('child_process')
const https = require('https')

let mainWindow
let currentTransparency = 'none' // 'none' | 'glass' | 'liquid'
let tray = null
let isQuitting = false

// ── One-time elevated helper (Scheduled Task) ────────────────────────────────
// Some operations (trimming other users'/system processes' memory, deleting
// protected junk folders, reading certain thermal sensors) need admin rights
// on Windows. Instead of prompting UAC every single time, we register a
// Scheduled Task once (with "Run with highest privileges"), disabled so it
// never runs on its own. After that one-time setup, we can trigger it with
// `schtasks /Run`, which Windows executes elevated *without* showing UAC
// again, because the user already consented when the task was created.
const TASK_NAME = 'StorageOS-ElevatedHelper'
const isElevatedTaskProcess = process.argv.includes('--elevated-task')

function jobPaths() {
  const dir = path.join(os.homedir(), '.storageos')
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }) } catch (_) {}
  }
  return {
    job: path.join(dir, 'storageos-elevated-job.json'),
    result: path.join(dir, 'storageos-elevated-result.json'),
  }
}

function isTaskRegistered() {
  if (process.platform !== 'win32') return false
  try {
    execSync(`schtasks /Query /TN "${TASK_NAME}"`, { timeout: 5000, stdio: 'ignore' })
    return true
  } catch (_) { return false }
}

function elevatedTaskCommand() {
  const exePath = process.execPath
  // In dev, execPath is electron.exe and needs the app's entry path too.
  // In a packaged build, execPath *is* the app, so no extra arg is needed.
  return app.isPackaged
    ? `'${exePath}' --elevated-task`
    : `'${exePath}' '${app.getAppPath()}' --elevated-task`
}

async function runElevatedJob(job, timeoutMs = 15000) {
  if (process.platform !== 'win32') return { ok: false, error: 'Only supported on Windows.' }
  if (!isTaskRegistered()) return { ok: false, error: 'not-setup' }
  const { job: jobFile, result: resultFile } = jobPaths()
  try { fs.unlinkSync(resultFile) } catch (_) {}
  try {
    fs.writeFileSync(jobFile, JSON.stringify(job))
    execSync(`schtasks /Run /TN "${TASK_NAME}"`, { timeout: 10000 })
  } catch (e) {
    return { ok: false, error: e.message }
  }
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(resultFile)) {
      await new Promise(r => setTimeout(r, 150)) // let the write settle
      try {
        const data = JSON.parse(fs.readFileSync(resultFile, 'utf8'))
        try { fs.unlinkSync(resultFile) } catch (_) {}
        try { fs.unlinkSync(jobFile) } catch (_) {}
        return data
      } catch (_) {}
    }
    await new Promise(r => setTimeout(r, 150))
  }
  return { ok: false, error: 'Elevated helper timed out.' }
}

// Runs inside the elevated, headless task instance (spawned by schtasks).
async function runElevatedTaskAndExit() {
  const { job: jobFile, result: resultFile } = jobPaths()
  let result = { ok: false, error: 'No job file found.' }
  try {
    const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'))
    result = await executeJob(job)
  } catch (e) {
    result = { ok: false, error: e.message }
  }
  try { fs.writeFileSync(resultFile, JSON.stringify(result)) } catch (_) {}
  app.exit(0)
}

if (isElevatedTaskProcess) {
  app.whenReady().then(runElevatedTaskAndExit)
}

function createWindow(transparency = 'none') {
  const isGlass = transparency !== 'none'

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    transparent: isGlass,
    backgroundColor: isGlass ? '#00000000' : '#F2EFE9',
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
    show: false,
    icon: path.join(__dirname, 'assets', 'icon.png'),
  })

  mainWindow = win

  // Windows 11 real glass blur behind window
  if (process.platform === 'win32' && isGlass) {
    try {
      // Electron 28+ supports backgroundMaterial for Win11 Mica/Acrylic
      win.setBackgroundMaterial(transparency === 'liquid' ? 'acrylic' : 'mica')
    } catch (e) {
      // Older Electron: fall back to vibrancy hack
      try { win.setVibrancy('fullscreen-ui') } catch (_) {}
    }
  }

  win.loadFile(path.join(__dirname, 'src', 'index.html'))

  win.once('ready-to-show', () => {
    if (mainWindow === win) win.show()
    
    const folderArg = process.argv.find((arg, index) => {
      if (index === 0) return false
      if (!app.isPackaged && index === 1 && arg === '.') return false
      if (arg.startsWith('-')) return false
      try {
        return fs.existsSync(arg) && fs.statSync(arg).isDirectory()
      } catch (_) { return false }
    })
    
    if (folderArg) {
      win.webContents.once('did-finish-load', () => {
        win.webContents.send('open-folder-arg', folderArg)
      })
    }
  })

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      win.hide()
    }
  })

  // Only clear the shared reference if this window is still the active one.
  // Prevents a race where an old window's 'closed' event fires *after* a
  // brand new window has already been created (e.g. during transparency
  // switching), which used to null out mainWindow and crash on .show().
  win.on('closed', () => { if (mainWindow === win) mainWindow = null })

  return win
}

function createTray() {
  if (tray) return
  tray = new Tray(path.join(__dirname, 'assets', 'icon.png'))
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open StorageOS', click: () => { mainWindow?.show(); mainWindow?.focus() } },
    { type: 'separator' },
    { label: 'Quit', click: () => {
      isQuitting = true
      app.quit()
    } }
  ])
  tray.setToolTip('StorageOS')
  tray.setContextMenu(contextMenu)
  tray.on('double-click', () => {
    mainWindow?.show()
    mainWindow?.focus()
  })
}

let lastScanTime = 0
function startBackgroundScanner() {
  setInterval(async () => {
    const now = Date.now()
    const isVisible = mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized()
    const interval = isVisible ? 3 * 60 * 1000 : 20 * 60 * 1000
    if (now - lastScanTime >= interval) {
      lastScanTime = now
      try {
        await runBackgroundJunkScan()
      } catch (_) {}
    }
  }, 30000) // check every 30 seconds
}

if (!isElevatedTaskProcess) {
  app.whenReady().then(() => {
    createWindow()
    createTray()
    startBackgroundScanner()
    app.on('activate', () => { if (!mainWindow) createWindow() })
  })

  app.on('window-all-closed', () => {
    // Keep running in tray
  })
}

// ── Window controls ─────────────────────────────────────────────────────────
ipcMain.on('win-minimize', () => mainWindow?.minimize())
ipcMain.on('win-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize()
  else mainWindow?.maximize()
})
ipcMain.on('win-close', () => mainWindow?.close())

// ── Transparency switching ───────────────────────────────────────────────────
ipcMain.on('set-transparency', (e, mode) => {
  currentTransparency = mode
  const oldWindow = mainWindow
  const bounds = oldWindow ? oldWindow.getBounds() : undefined
  const win = createWindow(mode)
  win.once('ready-to-show', () => {
    if (bounds) win.setBounds(bounds)
    win.show()
    win.webContents.send('transparency-mode', mode)
    // Only close the old window once the new one is safely up, and only
    // if it's genuinely a different, still-open window.
    if (oldWindow && oldWindow !== win && !oldWindow.isDestroyed()) {
      oldWindow.destroy()
    }
  })
})

// ── Lightweight cache for slow/rarely-changing system calls ─────────────────
// Several systeminformation calls (cpu(), memLayout(), diskLayout(),
// cpuTemperature() fallback probes) are either slow or basically static
// across a few seconds. Caching them cuts perceived page-load time a lot
// without sacrificing freshness of the numbers that actually move
// (currentLoad, mem(), processes(), networkStats()), which are never cached.
const _cache = new Map()
async function cached(key, ttlMs, fn) {
  const hit = _cache.get(key)
  const now = Date.now()
  if (hit && now - hit.t < ttlMs) return hit.v
  const v = await fn()
  _cache.set(key, { v, t: now })
  return v
}

// ── Real system data ─────────────────────────────────────────────────────────

ipcMain.handle('get-disks', async () => {
  try {
    const [fsSize, diskLayout] = await Promise.all([
      si.fsSize(),
      cached('diskLayout', 30000, () => si.diskLayout()),
    ])
    return { fsSize, diskLayout }
  } catch (e) { return { error: e.message } }
})

ipcMain.handle('get-ram', async () => {
  try {
    const [mem, memLayout, processes] = await Promise.all([
      si.mem(),
      cached('memLayout', 30000, () => si.memLayout()),
      cached('processes', 1500, () => si.processes()),
    ])
    return { mem, memLayout, processes }
  } catch (e) { return { error: e.message } }
})

let _tempUnavailable = false
async function getCpuTemp() {
  try {
    const t = await si.cpuTemperature()
    if (t && typeof t.main === 'number' && t.main > 0) return t
  } catch (_) {}
  if (_tempUnavailable) return { main: null }
  // Fallback for Windows systems where systeminformation can't read sensors
  // without extra drivers: try the ACPI thermal zone via WMI once, then
  // remember whether it's usable to avoid repeating a slow, failing probe.
  if (process.platform === 'win32') {
    try {
      const out = execSync(
        'powershell -NoProfile -Command "(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Select-Object -First 1 -ExpandProperty CurrentTemperature)"',
        { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim()
      const raw = parseFloat(out)
      if (!isNaN(raw) && raw > 0) {
        const celsius = raw / 10 - 273.15
        return { main: celsius }
      }
    } catch (_) {}
  }
  _tempUnavailable = true
  return { main: null }
}

ipcMain.handle('get-cpu', async () => {
  try {
    const [cpu, load, processes] = await Promise.all([
      cached('cpu', 60000, () => si.cpu()),
      si.currentLoad(),
      cached('processes', 1500, () => si.processes()),
    ])
    let temp = await getCpuTemp()
    if ((temp.main == null) && isTaskRegistered()) {
      const elevated = await runElevatedJob({ type: 'get-cpu-temp' })
      if (elevated.ok && elevated.main != null) temp = { main: elevated.main }
    }
    return { cpu, load, temp, processes }
  } catch (e) { return { error: e.message } }
})

// ── GPU (integrated + dedicated) ─────────────────────────────────────────────
function classifyGpu(c) {
  const model = (c.model || '').toLowerCase()
  const vendor = (c.vendor || '').toLowerCase()
  const isIntegrated = model.includes('integrated') || model.includes('uhd') ||
    model.includes('iris') || model.includes('vega') && model.includes('graphics') ||
    (vendor.includes('intel') && !model.includes('arc'))
  return isIntegrated ? 'integrated' : 'dedicated'
}

async function getGpuInfo() {
  const graphics = await cached('graphics', 5000, () => si.graphics())
  const controllers = (graphics.controllers || []).map(c => ({
    vendor: c.vendor || 'Unknown',
    model: c.model || 'Unknown GPU',
    kind: classifyGpu(c),
    vram: c.vram || null,
    temperatureGpu: (typeof c.temperatureGpu === 'number' && c.temperatureGpu > 0) ? c.temperatureGpu : null,
    utilizationGpu: (typeof c.utilizationGpu === 'number') ? c.utilizationGpu : null,
    memoryUsed: (typeof c.memoryUsed === 'number') ? c.memoryUsed : null,
    memoryTotal: (typeof c.memoryTotal === 'number') ? c.memoryTotal : (c.vram ? c.vram * 1024 * 1024 : null),
    live: false,
  }))

  // Live, accurate stats for NVIDIA dedicated GPUs (works without admin)
  try {
    const out = execSync(
      'nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits',
      { encoding: 'utf8', timeout: 3000 }
    )
    out.trim().split('\n').filter(Boolean).forEach(line => {
      const [name, temp, util, memUsed, memTotal] = line.split(',').map(s => (s || '').trim())
      let target = controllers.find(c => name && c.model.toLowerCase().includes(name.toLowerCase().split(' ')[0]))
      if (!target) { target = controllers.find(c => c.kind === 'dedicated') || controllers[0] }
      if (target) {
        target.temperatureGpu = parseFloat(temp) || target.temperatureGpu
        target.utilizationGpu = parseFloat(util) || target.utilizationGpu
        target.memoryUsed = (parseFloat(memUsed) || 0) * 1024 * 1024
        target.memoryTotal = (parseFloat(memTotal) || 0) * 1024 * 1024
        target.live = true
      }
    })
  } catch (_) { /* no nvidia-smi (AMD/Intel-only or not on PATH) — that's fine */ }

  return controllers
}

ipcMain.handle('get-gpu', async () => {
  try {
    let controllers = await getGpuInfo()
    const missingTemp = controllers.some(c => c.temperatureGpu == null)
    if (missingTemp && isTaskRegistered()) {
      const elevated = await runElevatedJob({ type: 'get-gpu' })
      if (elevated.ok && Array.isArray(elevated.controllers)) {
        controllers = controllers.map(c => {
          const match = elevated.controllers.find(e => e.model === c.model)
          return match && match.temperatureGpu != null ? { ...c, temperatureGpu: match.temperatureGpu, utilizationGpu: match.utilizationGpu ?? c.utilizationGpu } : c
        })
      }
    }
    return { controllers }
  } catch (e) { return { error: e.message, controllers: [] } }
})

ipcMain.handle('get-network', async () => {
  try {
    const [stats, ifaces] = await Promise.all([
      si.networkStats(),
      cached('ifaces', 10000, () => si.networkInterfaces()),
    ])
    return { stats, ifaces }
  } catch (e) { return { error: e.message } }
})

ipcMain.handle('get-ping', async () => {
  try {
    const isWin = process.platform === 'win32'
    const cmd = isWin ? 'ping -n 1 -w 1500 8.8.8.8' : 'ping -c 1 -W 1 8.8.8.8'
    const out = execSync(cmd, { encoding: 'utf8', timeout: 3000 })
    const m = isWin
      ? out.match(/time[=<]\s*(\d+)ms/i)
      : out.match(/time[=<]\s*([\d.]+)\s*ms/i)
    return { ms: m ? Math.round(parseFloat(m[1])) : null }
  } catch (e) { return { ms: null, error: e.message } }
})

// ── RAM boost ────────────────────────────────────────────────────────────────
// Trims the working sets of running processes so memory that's idle-but-
// resident gets handed back to the OS as "available" (a standard, safe
// technique used by most RAM-cleaner utilities; it does not close or kill
// anything, so trimmed memory can always be paged back in on demand).
// Without admin rights, this can only trim processes owned by the current
// user; with the one-time elevated helper set up, it can trim everything.
async function doBoostRam() {
  const logFile = path.join(os.homedir(), '.storageos', 'ram-boost-debug.log')
  try {
    if (process.platform === 'win32') {
      const before = await si.mem()
      const logScriptPath = path.join(os.homedir(), '.storageos', 'run-boost.ps1')
      const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -MemberDefinition '[DllImport("psapi.dll", SetLastError=true)] public static extern bool EmptyWorkingSet(IntPtr hProcess);' -Name Mem -Namespace Win32Boost
$success = 0
$failed = 0
$details = @()
Get-Process | ForEach-Object {
    if ($_.Id -gt 4) {
        $h = $_.Handle
        if ($h -and $h -ne [IntPtr]::Zero) {
            $res = [Win32Boost.Mem]::EmptyWorkingSet($h)
            if ($res) {
                $success++
            } else {
                $failed++
                $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
                $details += "$($_.Name) (PID $($_.Id)) error: $err"
            }
        }
    }
}
"Successes: $success, Failures: $failed" | Out-File -FilePath "${logFile.replace(/"/g, '`"')}" -Append
if ($details.Count -gt 0) {
    "Failed processes details:" | Out-File -FilePath "${logFile.replace(/"/g, '`"')}" -Append
    $details | Out-File -FilePath "${logFile.replace(/"/g, '`"')}" -Append
}
`
      fs.writeFileSync(logScriptPath, psScript, 'utf8')
      fs.appendFileSync(logFile, `\n--- Boost Started at ${new Date().toISOString()} ---\nBefore available: ${before.available}\n`, 'utf8')
      
      execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${logScriptPath}"`, { timeout: 15000 })
      await new Promise(r => setTimeout(r, 1500))
      const after = await si.mem()
      
      fs.appendFileSync(logFile, `After available: ${after.available}\nFreed bytes: ${after.available - before.available}\n--- Boost Completed ---\n`, 'utf8')
      try { fs.unlinkSync(logScriptPath) } catch (_) {}
      
      return { ok: true, freedBytes: Math.max(0, after.available - before.available) }
    }
    if (process.platform === 'darwin') {
      try { execSync('purge', { timeout: 15000 }) } catch (_) {}
      return { ok: true, freedBytes: 0 }
    }
    return { ok: false, error: 'RAM boost is only supported on Windows and macOS.' }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

ipcMain.handle('boost-ram', async () => {
  let result
  if (isTaskRegistered()) {
    result = await runElevatedJob({ type: 'boost-ram' })
    if (result.error === 'not-setup') result = await doBoostRam() // race guard
  } else {
    result = await doBoostRam()
  }
  _cache.delete('mem')
  _cache.delete('processes')
  return result
})

// ── Elevated helper setup ────────────────────────────────────────────────────
ipcMain.handle('is-elevated-setup', async () => ({ ok: isTaskRegistered() }))

ipcMain.handle('setup-elevated-helper', async () => {
  if (process.platform !== 'win32') return { ok: false, error: 'Only supported on Windows.' }
  try {
    const trCmd = app.isPackaged
      ? `"${process.execPath}" --elevated-task`
      : `"${process.execPath}" "${app.getAppPath()}" --elevated-task`
      
    const taskPath = 'C:\\Windows\\System32\\Tasks\\' + TASK_NAME

    // PowerShell script:
    // 1. Delete existing task if any
    // 2. Create the task with highest privileges
    // 3. Grant Read/Execute permissions on the task file to standard users group (SID S-1-5-32-545) using native ACL cmdlets
    const psScript = `
$ErrorActionPreference = 'Stop'
try { Start-Process schtasks -ArgumentList '/Delete','/TN','${TASK_NAME}','/F' -NoNewWindow -Wait -ErrorAction SilentlyContinue } catch {}
Start-Process schtasks -ArgumentList '/Create','/TN','${TASK_NAME}','/TR','"${trCmd.replace(/'/g, "''").replace(/"/g, '\\"')}"','/SC','ONCE','/ST','00:00','/RL','HIGHEST','/F' -NoNewWindow -Wait
$taskFile = '${taskPath.replace(/'/g, "''")}'
if (Test-Path $taskFile) {
    $acl = Get-Acl $taskFile
    $sid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545')
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'ReadAndExecute', 'Allow')
    $acl.SetAccessRule($rule)
    Set-Acl $taskFile $acl
}
`;

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    const psWrapper = `Start-Process powershell -ArgumentList '-NoProfile','-EncodedCommand','${encoded}' -Verb RunAs -Wait -WindowStyle Hidden`
    
    execSync(`powershell -NoProfile -Command "${psWrapper.replace(/"/g, '\\"')}"`, { timeout: 30000 })

    const ok = isTaskRegistered()
    return { ok, error: ok ? undefined : 'Setup did not complete (was the prompt cancelled?)' }
  } catch (e) {
    return { ok: false, error: e.message }
  }
})

// Dispatcher used only inside the elevated headless task process.
async function executeJob(job) {
  switch (job?.type) {
    case 'boost-ram': return await doBoostRam()
    case 'get-cpu-temp': return { ok: true, ...(await getCpuTemp()) }
    case 'get-gpu': return { ok: true, controllers: await getGpuInfo() }
    case 'clean-junk': {
      try { cleanDir(job.path); return { ok: true } }
      catch (e) { return { ok: false, error: e.message } }
    }
    default: return { ok: false, error: 'Unknown job type: ' + job?.type }
  }
}

ipcMain.handle('get-system', async () => {
  try {
    const [sys, os_info, bios, board, graphics] = await Promise.all([
      si.system(),
      si.osInfo(),
      si.bios(),
      si.baseboard(),
      si.graphics()
    ])
    return { sys, os_info, bios, board, graphics, uptime: os.uptime() }
  } catch (e) { return { error: e.message } }
})

ipcMain.handle('get-processes', async () => {
  try {
    const procs = await si.processes()
    return procs
  } catch (e) { return { error: e.message } }
})

ipcMain.handle('get-startup', async () => {
  // Windows: query startup programs via reg/wmic
  try {
    if (process.platform !== 'win32') return { list: [] }
    const out = execSync(
      'wmic startup get Caption,Command,Location /format:csv 2>nul',
      { encoding: 'utf8', timeout: 5000 }
    )
    const lines = out.trim().split('\n').filter(l => l.includes(',') && !l.startsWith('Node'))
    const list = lines.map(line => {
      const parts = line.split(',')
      return { name: parts[1] || '', command: parts[2] || '', location: parts[3] || '' }
    }).filter(x => x.name)
    return { list }
  } catch (e) { return { list: [], error: e.message } }
})

const cleanedPaths = new Set()

ipcMain.handle('clear-junk-cache', () => {
  cleanedPaths.clear()
  return { ok: true }
})

ipcMain.handle('scan-junk', async () => {
  // Scan real junk locations on Windows
  const results = []
  const dirs = [
    { label: 'Windows Temp', path: 'C:\\Windows\\Temp' },
    { label: 'User Temp', path: os.tmpdir() },
    { label: 'Prefetch', path: 'C:\\Windows\\Prefetch' },
    { label: 'Recent Files', path: path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Recent') },
    { label: 'IE Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Windows', 'INetCache') },
    { label: 'Chrome Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cache') },
    { label: 'Edge Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache') },
    { label: 'Firefox Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Mozilla', 'Firefox', 'Profiles') },
    { label: 'Recycle Bin', path: 'C:\\$Recycle.Bin' },
    { label: 'Windows Update Cache', path: 'C:\\Windows\\SoftwareDistribution\\Download' },
    { label: 'Thumbnail Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Windows', 'Explorer') },
  ]
  for (const d of dirs) {
    if (cleanedPaths.has(d.path)) continue
    try {
      const size = getDirSize(d.path)
      if (size > 0) results.push({ label: d.label, path: d.path, size })
    } catch (_) {}
  }
  return results
})

ipcMain.handle('clean-junk', async (e, dirPath) => {
  try {
    if (!dirPath || dirPath.length < 4) return { ok: false, error: 'Invalid path' }
    cleanDir(dirPath)
    cleanedPaths.add(dirPath)
    return { ok: true }
  } catch (err) {
    // Some protected folders (Prefetch, Windows Update cache, etc.) need
    // admin rights to delete. Fall back to the elevated helper if it's set up.
    const isPermissionIssue = /EPERM|EACCES|denied/i.test(err.message || '')
    if (isPermissionIssue && isTaskRegistered()) {
      const result = await runElevatedJob({ type: 'clean-junk', path: dirPath })
      if (result.ok) {
        cleanedPaths.add(dirPath)
        return result
      }
      return { ok: false, error: result.error || err.message, needsAdmin: true }
    }
    cleanedPaths.add(dirPath) // Even on partial/ignored errors, treat as cleaned to drop from UI
    return { ok: false, error: err.message, needsAdmin: isPermissionIssue }
  }
})

ipcMain.handle('scan-large-files', async (e, drivePath) => {
  try {
    const files = []
    const minSize = 100 * 1024 * 1024 // files > 100MB
    let targetPath = drivePath
    if (targetPath && /^[a-zA-Z]:$/.test(targetPath)) {
      targetPath += '\\'
    }
    if (targetPath) {
      await walkLarge(targetPath, files, minSize, 0)
    } else {
      const home = os.homedir()
      const targets = [
        path.join(home, 'Downloads'),
        path.join(home, 'Documents'),
        path.join(home, 'Desktop'),
        path.join(home, 'Videos'),
        path.join(home, 'Pictures'),
        path.join(home, 'Music')
      ]
      for (const t of targets) {
        if (fs.existsSync(t)) {
          await walkLarge(t, files, minSize, 0)
        }
      }
    }
    files.sort((a, b) => b.size - a.size)
    return files.slice(0, 50)
  } catch (err) { return [] }
})

ipcMain.handle('open-path', (e, p) => {
  shell.openPath(p)
})

ipcMain.handle('show-in-explorer', (e, p) => {
  shell.showItemInFolder(p)
})

ipcMain.handle('delete-file', async (e, p) => {
  try {
    await shell.trashItem(p)
    return { ok: true }
  } catch (err) { return { ok: false, error: err.message } }
})

ipcMain.handle('browse-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  })
  return result.canceled ? null : result.filePaths[0]
})

ipcMain.handle('open-external', async (e, url) => {
  try {
    await shell.openExternal(url)
    return { ok: true }
  } catch (err) { return { ok: false, error: err.message } }
})

ipcMain.handle('read-dir', async (e, dirPath) => {
  try {
    let targetPath = dirPath
    if (targetPath && /^[a-zA-Z]:$/.test(targetPath)) {
      targetPath += '\\'
    }
    const entries = fs.readdirSync(targetPath, { withFileTypes: true })
    const lnkFiles = entries.filter(entry => !entry.isDirectory() && entry.name.toLowerCase().endsWith('.lnk'))
    
    const shortcutMap = {}
    if (lnkFiles.length > 0 && process.platform === 'win32') {
      let tempFile = null
      try {
        const psScript = `
          $shell = New-Object -ComObject WScript.Shell;
          Get-ChildItem -Path '${targetPath.replace(/'/g, "''")}' -Filter *.lnk | ForEach-Object {
            try {
              $target = $shell.CreateShortcut($_.FullName).TargetPath;
              [PSCustomObject]@{ Path = $_.FullName; Target = $target }
            } catch {}
          } | ConvertTo-Json
        `
        tempFile = path.join(os.tmpdir(), `storageos-${Date.now()}-${Math.random().toString(36).substr(2, 5)}.ps1`)
        fs.writeFileSync(tempFile, psScript, 'utf8')
        const out = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempFile}"`, { encoding: 'utf8', timeout: 5000 })
        const parsed = JSON.parse(out.trim())
        const arr = Array.isArray(parsed) ? parsed : [parsed]
        arr.forEach(item => {
          if (item && item.Path && item.Target) {
            shortcutMap[item.Path.toLowerCase()] = item.Target
          }
        })
      } catch (_) {
      } finally {
        if (tempFile && fs.existsSync(tempFile)) {
          try { fs.unlinkSync(tempFile) } catch (_) {}
        }
      }
    }

    return entries.map(entry => {
      const full = path.join(dirPath, entry.name)
      let targetPath = null
      if (entry.name.toLowerCase().endsWith('.lnk')) {
        targetPath = shortcutMap[full.toLowerCase()] || null
      }
      return {
        name: entry.name,
        isDir: entry.isDirectory(),
        size: 0,
        path: full,
        ext: path.extname(entry.name).toLowerCase(),
        targetPath
      }
    })
  } catch (e) { return [] }
})

ipcMain.handle('get-file-icon', async (e, filePath) => {
  try {
    if (!filePath || typeof filePath !== 'string' || !fs.existsSync(filePath)) {
      return null
    }
    // Block direct getFileIcon queries on .lnk shortcut files to prevent Chromium DCHECK crashes
    if (filePath.toLowerCase().endsWith('.lnk')) {
      return null
    }
    const icon = await app.getFileIcon(filePath, { size: 'normal' })
    return icon.toDataURL()
  } catch (err) {
    return null
  }
})

ipcMain.handle('get-quick-access', async () => {
  try {
    const home = os.homedir()
    return [
      { name: 'Home', path: home, icon: '🏠' },
      { name: 'Desktop', path: path.join(home, 'Desktop'), icon: '💻' },
      { name: 'Downloads', path: path.join(home, 'Downloads'), icon: '📥' },
      { name: 'Documents', path: path.join(home, 'Documents'), icon: '📁' },
      { name: 'Pictures', path: path.join(home, 'Pictures'), icon: '🖼️' },
      { name: 'Videos', path: path.join(home, 'Videos'), icon: '🎥' }
    ]
  } catch (err) {
    return []
  }
})

ipcMain.handle('run-speed-test', async () => {
  try {
    const download = () => new Promise((resolve) => {
      const start = Date.now()
      // Cloudflare speed test 25MB file
      const req = https.get('https://speed.cloudflare.com/__down?bytes=25000000', (res) => {
        let size = 0
        res.on('data', chunk => size += chunk.length)
        res.on('end', () => {
          const duration = (Date.now() - start) / 1000
          resolve(duration > 0 ? size / duration : 0)
        })
      })
      req.on('error', () => resolve(0))
      req.setTimeout(10000, () => { req.destroy(); resolve(0) })
    })

    const upload = () => new Promise((resolve) => {
      const size = 10 * 1024 * 1024 // 10 MB payload
      const dummy = Buffer.alloc(size)
      const start = Date.now()
      const req = https.request('https://speed.cloudflare.com/__up', {
        method: 'POST',
        headers: { 'Content-Length': size }
      }, (res) => {
        res.on('data', () => {})
        res.on('end', () => {
          const duration = (Date.now() - start) / 1000
          resolve(duration > 0 ? size / duration : 0)
        })
      })
      req.on('error', () => resolve(0))
      req.setTimeout(10000, () => { req.destroy(); resolve(0) })
      req.write(dummy)
      req.end()
    })

    const dl = await download()
    const ul = await upload()

    return { ok: true, dl, ul }
  } catch (e) {
    return { ok: false, error: e.message }
  }
})

// ── Helpers ──────────────────────────────────────────────────────────────────

function getDirSize(dirPath) {
  let total = 0
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    for (const e of entries) {
      const full = path.join(dirPath, e.name)
      try {
        if (e.isDirectory()) total += getDirSize(full)
        else total += fs.statSync(full).size
      } catch (_) {}
    }
  } catch (_) {}
  return total
}

function cleanDir(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    for (const e of entries) {
      const full = path.join(dirPath, e.name)
      try {
        if (e.isDirectory()) { cleanDir(full); fs.rmdirSync(full) }
        else fs.unlinkSync(full)
      } catch (_) {}
    }
  } catch (_) {}
}

async function walkLarge(dir, results, minSize, depth) {
  if (depth > 3) return // Scanning depth limit for fast response (60ms)
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true })
    await Promise.all(entries.map(async (e) => {
      const nameLower = e.name.toLowerCase()
      if (e.name.startsWith('$') || 
          e.name.startsWith('.') || 
          nameLower === 'appdata' || 
          nameLower === 'node_modules' || 
          nameLower === 'local settings' || 
          nameLower === 'system volume information') {
        return
      }
      const full = path.join(dir, e.name)
      try {
        const stat = await fs.promises.lstat(full)
        if (stat.isSymbolicLink()) return // Skip NTFS junctions and symbolic links
        if (stat.isDirectory()) {
          await walkLarge(full, results, minSize, depth + 1)
        } else if (stat.size >= minSize) {
          results.push({ name: e.name, path: full, size: stat.size, mtime: stat.mtime })
        }
      } catch (_) {}
    }))
  } catch (_) {}
}

async function runBackgroundJunkScan() {
  const dirs = [
    { label: 'Windows Temp', path: 'C:\\Windows\\Temp' },
    { label: 'User Temp', path: os.tmpdir() },
    { label: 'Prefetch', path: 'C:\\Windows\\Prefetch' },
    { label: 'Recent Files', path: path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Recent') },
    { label: 'IE Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Windows', 'INetCache') },
    { label: 'Chrome Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cache') },
    { label: 'Edge Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache') },
    { label: 'Firefox Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Mozilla', 'Firefox', 'Profiles') },
    { label: 'Recycle Bin', path: 'C:\\$Recycle.Bin' },
    { label: 'Windows Update Cache', path: 'C:\\Windows\\SoftwareDistribution\\Download' },
    { label: 'Thumbnail Cache', path: path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Windows', 'Explorer') },
  ]
  let totalJunk = 0
  for (const d of dirs) {
    try {
      const currentSize = getDirSize(d.path)
      if (cleanedPaths.has(d.path)) {
        const lockedSize = cleanedPaths.get(d.path) || 0
        const newJunk = Math.max(0, currentSize - lockedSize)
        totalJunk += newJunk
      } else {
        totalJunk += currentSize
      }
    } catch (_) {}
  }

  if (totalJunk > 500 * 1024 * 1024) {
    if (Notification.isSupported()) {
      const formatted = (totalJunk / (1024 * 1024)).toFixed(0) + ' MB'
      const notification = new Notification({
        title: 'StorageOS: Junk Files Alert',
        body: `You have ${formatted} of junk files ready to clean. Click here to open and free up space!`,
      })
      notification.on('click', () => {
        mainWindow?.show()
        mainWindow?.focus()
      })
      notification.show()
    }
  }
}

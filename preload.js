const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  // Window controls
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  close: () => ipcRenderer.send('win-close'),

  // Transparency
  setTransparency: (mode) => ipcRenderer.send('set-transparency', mode),
  onTransparencyMode: (cb) => ipcRenderer.on('transparency-mode', (_, m) => cb(m)),

  // System data
  getDisks: () => ipcRenderer.invoke('get-disks'),
  getRam: () => ipcRenderer.invoke('get-ram'),
  getCpu: () => ipcRenderer.invoke('get-cpu'),
  getNetwork: () => ipcRenderer.invoke('get-network'),
  getSystem: () => ipcRenderer.invoke('get-system'),
  getProcesses: () => ipcRenderer.invoke('get-processes'),
  getStartup: () => ipcRenderer.invoke('get-startup'),
  getPing: () => ipcRenderer.invoke('get-ping'),
  boostRam: () => ipcRenderer.invoke('boost-ram'),
  getGpu: () => ipcRenderer.invoke('get-gpu'),
  isElevatedSetup: () => ipcRenderer.invoke('is-elevated-setup'),
  setupElevatedHelper: () => ipcRenderer.invoke('setup-elevated-helper'),
  runSpeedTest: () => ipcRenderer.invoke('run-speed-test'),

  // Cleanup
  scanJunk: () => ipcRenderer.invoke('scan-junk'),
  cleanJunk: (path) => ipcRenderer.invoke('clean-junk', path),
  clearJunkCache: () => ipcRenderer.invoke('clear-junk-cache'),
  scanLargeFiles: (drive) => ipcRenderer.invoke('scan-large-files', drive),

  // File ops
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  showInExplorer: (p) => ipcRenderer.invoke('show-in-explorer', p),
  deleteFile: (p) => ipcRenderer.invoke('delete-file', p),
  browseFolder: () => ipcRenderer.invoke('browse-folder'),
  readDir: (p) => ipcRenderer.invoke('read-dir', p),
  getFileIcon: (p) => ipcRenderer.invoke('get-file-icon', p),
  getQuickAccess: () => ipcRenderer.invoke('get-quick-access'),
  onOpenFolderArg: (cb) => ipcRenderer.on('open-folder-arg', (_, path) => cb(path)),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
})

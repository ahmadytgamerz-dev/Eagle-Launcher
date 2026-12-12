const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eagleAPI', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  openGameFolder: () => ipcRenderer.send('open-game-folder'),
  loginMicrosoft: () => ipcRenderer.invoke('login-microsoft'),
  launchGame: (options) => ipcRenderer.invoke('launch-game', options),
  onProgress: (callback) => ipcRenderer.on('launch-progress', (_, data) => callback(data)),
  onGameStarted: (callback) => ipcRenderer.on('game-started', () => callback()),
  onGameClosed: (callback) => ipcRenderer.on('game-closed', (_, code) => callback(code))
});

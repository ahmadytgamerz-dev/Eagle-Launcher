const path = require('path');
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { launchEagleMinecraft, getLauncherRoot } = require('./auto-setup');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 720,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('launch-minecraft', async (event, payload = {}) => {
  try {
    const result = await launchEagleMinecraft(payload, (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('launch-status', status);
      } else if (event.sender && !event.sender.isDestroyed()) {
        event.sender.send('launch-status', status);
      }
    });

    return { ok: true, ...result };
  } catch (err) {
    console.error('[EagleLauncher Error]', err);
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('open-launcher-folder', async () => {
  const folderPath = getLauncherRoot();
  await shell.openPath(folderPath);
  return folderPath;
});

ipcMain.on('window-minimize', () => {
  mainWindow?.minimize();
});

ipcMain.on('window-close', () => {
  mainWindow?.close();
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

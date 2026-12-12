const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { Auth } = require('msmc');
const DiscordRPC = require('discord-rpc');

let mainWindow;
const launcher = new Client();

// ==========================================
// LAUNCHER CONFIGURATION (Apne hisab se edit karo)
// ==========================================
const CONFIG = {
  serverName: "Eagle Network",
  serverIP: "play.eaglehost.xyz", // Apne server ka IP/Domain dalo
  defaultVersion: "1.21.4",       // Minecraft Version
  modManifestUrl: "",             // Optional: JSON URL e.g. "https://raw.githubusercontent.com/.../mods.json"
  discordClientId: ""             // Optional: Discord Developer Portal se Application ID dalo
};

// Discord Rich Presence Setup
if (CONFIG.discordClientId) {
  DiscordRPC.register(CONFIG.discordClientId);
  const rpc = new DiscordRPC.Client({ transport: 'ipc' });
  rpc.on('ready', () => {
    rpc.setActivity({
      details: `Playing ${CONFIG.serverName}`,
      state: 'In Eagle Launcher',
      startTimestamp: new Date(),
      largeImageKey: 'logo',
      largeImageText: 'Eagle Launcher',
      instance: false,
    });
  });
  rpc.login({ clientId: CONFIG.discordClientId }).catch(console.error);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 680,
    minWidth: 960,
    minHeight: 600,
    frame: false, // Custom sleek titlebar
    backgroundColor: '#070b14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Window Controls
ipcMain.on('window-minimize', () => mainWindow.minimize());
ipcMain.on('window-maximize', () => {
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('window-close', () => mainWindow.close());
ipcMain.on('open-external', (_, url) => shell.openExternal(url));

// Get Game Directory
function getGameDir() {
  const dir = path.join(app.getPath('appData'), '.eaglelauncher');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Open Game Folder
ipcMain.on('open-game-folder', () => {
  shell.openPath(getGameDir());
});

// Microsoft Login Handler
ipcMain.handle('login-microsoft', async () => {
  try {
    const authManager = new Auth("select_account");
    const xboxManager = await authManager.launch("electron");
    const token = await xboxManager.getMinecraft();
    return {
      success: true,
      auth: token.mclc(),
      username: token.profile.name,
      uuid: token.profile.id,
      type: 'microsoft'
    };
  } catch (err) {
    return { success: false, error: err.message || "Microsoft Login Failed" };
  }
});

// Auto-Mod Sync Function
async function syncMods(gameDir, sendStatus) {
  if (!CONFIG.modManifestUrl) return;
  try {
    sendStatus("Checking server mods...");
    const modsDir = path.join(gameDir, 'mods');
    if (!fs.existsSync(modsDir)) fs.mkdirSync(modsDir, { recursive: true });

    const { data } = await axios.get(CONFIG.modManifestUrl);
    // Expected JSON format: [{ "name": "eagle-hub.jar", "url": "https://..." }]
    for (const mod of data) {
      const filePath = path.join(modsDir, mod.name);
      if (!fs.existsSync(filePath)) {
        sendStatus(`Downloading ${mod.name}...`);
        const writer = fs.createWriteStream(filePath);
        const response = await axios({ url: mod.url, method: 'GET', responseType: 'stream' });
        response.data.pipe(writer);
        await new Promise((resolve, reject) => {
          writer.on('finish', resolve);
          writer.on('error', reject);
        });
      }
    }
  } catch (e) {
    sendStatus("Mod sync skipped (offline or invalid manifest).");
  }
}

// Launch Minecraft Handler
ipcMain.handle('launch-game', async (event, options) => {
  const { username, authType, msAuth, version, ramGB, autoJoin, javaPath } = options;
  const gameDir = getGameDir();

  const sendProgress = (data) => {
    if (mainWindow) mainWindow.webContents.send('launch-progress', data);
  };

  try {
    await syncMods(gameDir, (msg) => sendProgress({ status: msg, percent: 15 }));

    const authorization = authType === 'microsoft' && msAuth
      ? msAuth
      : Authenticator.getAuth(username || "JevSim");

    const launchOptions = {
      clientPackage: null,
      authorization: authorization,
      root: gameDir,
      version: {
        number: version || CONFIG.defaultVersion,
        type: "release"
      },
      memory: {
        max: `${ramGB || 4}G`,
        min: "1G"
      },
      overrides: {
        detached: false
      }
    };

    if (javaPath && javaPath.trim() !== "") {
      launchOptions.javaPath = javaPath.trim();
    }

    if (autoJoin && CONFIG.serverIP) {
      const [host, port] = CONFIG.serverIP.split(':');
      launchOptions.quickPlay = {
        type: "multiplayer",
        identifier: port ? `${host}:${port}` : `${host}:25565`
      };
    }

    sendProgress({ status: "Preparing Minecraft assets...", percent: 30 });

    launcher.removeAllListeners();

    launcher.on('debug', (e) => console.log('[DEBUG]', e));
    launcher.on('data', (e) => {
      console.log('[GAME]', e);
      if (e.includes('Setting user:') || e.includes('LWJGL')) {
        sendProgress({ status: "Game Window Launching!", percent: 100 });
        mainWindow.webContents.send('game-started');
      }
    });

    launcher.on('progress', (e) => {
      const percent = Math.min(95, Math.round((e.task / e.total) * 100));
      sendProgress({
        status: `Downloading ${e.type} (${e.task}/${e.total})...`,
        percent
      });
    });

    launcher.on('close', (code) => {
      mainWindow.webContents.send('game-closed', code);
    });

    await launcher.launch(launchOptions);
    return { success: true };

  } catch (err) {
    return { success: false, error: err.message || "Failed to launch Minecraft" };
  }
});
                                              

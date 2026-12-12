const fs = require('fs');
const path = require('path');
const https = require('https');
const { execSync } = require('child_process');
const { Client, Authenticator } = require('minecraft-launcher-core');

const ADOPTIUM_JAVA21_URL =
  'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk';

function getLauncherRoot() {
  const baseDir =
    process.env.APPDATA ||
    process.env.LOCALAPPDATA ||
    path.join(require('os').homedir(), 'AppData', 'Roaming');
  const root = path.join(baseDir, '.eaglelauncher');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function downloadFile(url, destPath, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects while downloading Java 21'));

    https
      .get(url, (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          return resolve(downloadFile(res.headers.location, destPath, onProgress, redirects + 1));
        }

        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Java 21 download failed with HTTP ${res.statusCode}`));
        }

        const totalBytes = Number(res.headers['content-length'] || 0);
        let downloadedBytes = 0;
        const fileStream = fs.createWriteStream(destPath);

        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          if (onProgress && totalBytes > 0) {
            onProgress({
              stage: 'java',
              percent: Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)),
              message: `Downloading Java 21... ${Math.round(downloadedBytes / 1048576)}MB / ${Math.round(totalBytes / 1048576)}MB`,
            });
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close(() => resolve(destPath));
        });

        fileStream.on('error', (err) => {
          fs.unlink(destPath, () => reject(err));
        });
      })
      .on('error', reject);
  });
}

function findJavaExe(dir) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === 'java.exe') {
      if (fullPath.toLowerCase().includes(`${path.sep}bin${path.sep}java.exe`)) {
        return fullPath;
      }
    } else if (entry.isDirectory()) {
      const found = findJavaExe(fullPath);
      if (found) return found;
    }
  }
  return null;
}

async function ensureJava21(launcherRoot, onStatus) {
  const javaDir = path.join(launcherRoot, 'java21');
  const existingJava = findJavaExe(javaDir);
  if (existingJava) {
    return existingJava;
  }

  fs.mkdirSync(javaDir, { recursive: true });
  const zipPath = path.join(launcherRoot, 'jdk21-win64.zip');

  if (onStatus) {
    onStatus({
      stage: 'java',
      percent: 5,
      message: 'Java 21 not found. Downloading automatically...',
    });
  }

  await downloadFile(ADOPTIUM_JAVA21_URL, zipPath, onStatus);

  if (onStatus) {
    onStatus({
      stage: 'java',
      percent: 99,
      message: 'Extracting Java 21...',
    });
  }

  execSync(
    `powershell -NoProfile -Command "Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${javaDir.replace(/'/g, "''")}' -Force"`,
    { stdio: 'pipe', windowsHide: true }
  );

  try {
    fs.unlinkSync(zipPath);
  } catch (_) {}

  const javaExe = findJavaExe(javaDir);
  if (!javaExe) {
    throw new Error('Java 21 extracted, but java.exe was not found.');
  }

  return javaExe;
}

function buildAuth(username, microsoftAuth) {
  if (microsoftAuth && microsoftAuth.access_token) {
    return microsoftAuth;
  }
  const cleanName = (username || 'JevSim').trim() || 'JevSim';
  return Authenticator.getAuth(cleanName);
}

async function launchEagleMinecraft(options, onStatus) {
  const launcherRoot = getLauncherRoot();
  const javaPath = await ensureJava21(launcherRoot, onStatus);

  const versionNumber = options.version || '1.21.1';
  const versionType = options.versionType || 'release';
  const ramMax = options.ramMax || '4G';
  const ramMin = options.ramMin || '2G';

  const launchOptions = {
    authorization: buildAuth(options.username, options.microsoftAuth),
    root: launcherRoot,
    javaPath,
    version: {
      number: versionNumber,
      type: versionType,
    },
    memory: {
      max: ramMax,
      min: ramMin,
    },
  };

  if (options.serverHost) {
    launchOptions.server = {
      host: options.serverHost,
      port: options.serverPort || 25565,
    };
  }

  const client = new Client();

  client.on('progress', (e) => {
    if (onStatus) {
      const percent = e.total > 0 ? Math.min(100, Math.round((e.task / e.total) * 100)) : 0;
      onStatus({
        stage: 'minecraft',
        percent,
        message: `${e.type || 'Downloading'}: ${e.task || 0}/${e.total || 0}`,
      });
    }
  });

  client.on('debug', (msg) => {
    if (onStatus) {
      onStatus({ stage: 'debug', message: String(msg) });
    }
  });

  client.on('data', (msg) => {
    if (onStatus) {
      onStatus({ stage: 'game-log', message: String(msg) });
    }
  });

  client.on('close', (code) => {
    if (onStatus) {
      onStatus({
        stage: 'closed',
        code,
        message:
          code === 0
            ? 'Minecraft closed cleanly.'
            : `Minecraft exited with code ${code}. Check logs if it did not open.`,
      });
    }
  });

  if (onStatus) {
    onStatus({
      stage: 'launching',
      percent: 100,
      message: 'Starting Minecraft process...',
    });
  }

  await client.launch(launchOptions);
  return { root: launcherRoot, javaPath };
}

module.exports = {
  getLauncherRoot,
  ensureJava21,
  launchEagleMinecraft,
};
    

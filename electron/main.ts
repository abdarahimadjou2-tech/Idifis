import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { startSchoolServer } from '../server';

interface DesktopModeConfig {
  mode: 'director' | 'observer';
  serverUrl?: string;
}

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'edifice-mode.json');
}

function readModeConfig(): DesktopModeConfig | null {
  try {
    const cfgPath = getConfigPath();
    if (!fs.existsSync(cfgPath)) return null;
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as DesktopModeConfig;
  } catch {
    return null;
  }
}

function writeModeConfig(cfg: DesktopModeConfig) {
  fs.writeFileSync(getConfigPath(), JSON.stringify(cfg, null, 2), 'utf8');
}

let mainWindow: BrowserWindow | null = null;
let serverHandle: Awaited<ReturnType<typeof startSchoolServer>> | null = null;

async function createWindow() {
  const appRoot = app.getAppPath();
  const iconCandidate = path.join(appRoot, 'electron', 'assets', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'مدرسة إيديفيس الأخضرية',
    ...(fs.existsSync(iconCandidate) ? { icon: iconCandidate } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.maximize();

  // Handle whatsapp:// links directly using the installed desktop WhatsApp client without opening a browser tab
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('whatsapp://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('whatsapp://')) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  const cfg = readModeConfig();
  if (cfg?.mode === 'observer' && cfg.serverUrl) {
    await mainWindow.loadURL(cfg.serverUrl);
    return;
  }

  // Default / Director mode: launch embedded SQLite + Express + WebSocket + mDNS server
  const dbPath = path.join(app.getPath('userData'), 'edifice.db');
  const distDir = fs.existsSync(path.join(appRoot, 'dist'))
    ? path.join(appRoot, 'dist')
    : path.join(__dirname, '..', '..', 'dist');

  try {
    serverHandle = await startSchoolServer({
      port: 3000,
      dbPath,
      enableVite: false,
      distDir,
      enableMdns: true,
    });
  } catch (err) {
    dialog.showErrorBox(
      'تعذر تشغيل خادم مدرسة إيديفيس',
      err instanceof Error ? err.message : 'تأكد أن المنفذ 3000 غير مستخدم من برنامج آخر.'
    );
    app.quit();
    return;
  }

  if (!cfg) {
    writeModeConfig({ mode: 'director' });
  }

  await mainWindow.loadURL(`http://127.0.0.1:${serverHandle.port}`);
}

ipcMain.handle('edifice:openWhatsApp', async (_event, url: string) => {
  if (typeof url === 'string' && url.startsWith('whatsapp://')) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('edifice:discoverServers', async () => {
  try {
    const { Bonjour } = await import('bonjour-service');
    const bonjour = new Bonjour();
    return await new Promise<Array<{ name: string; url: string }>>((resolve) => {
      const found: Array<{ name: string; url: string }> = [];
      const browser = bonjour.find({ type: 'edifice-school' }, (service) => {
        const ip = service.addresses?.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || service.host;
        if (ip) {
          found.push({ name: service.name, url: `http://${ip}:${service.port}` });
        }
      });
      setTimeout(() => {
        browser.stop();
        bonjour.destroy();
        resolve(found);
      }, 2500);
    });
  } catch {
    return [];
  }
});

ipcMain.handle('edifice:chooseBackupDir', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    title: 'اختر مجلد النسخ الاحتياطي التلقائي',
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('edifice:setMode', async (_event, cfg: DesktopModeConfig) => {
  writeModeConfig(cfg);
  if (cfg.mode === 'observer' && cfg.serverUrl && mainWindow) {
    await mainWindow.loadURL(cfg.serverUrl);
  }
  return true;
});

ipcMain.handle('edifice:printPage', async () => {
  if (!mainWindow) return false;
  return await new Promise<boolean>((resolve) => {
    mainWindow!.webContents.print(
      { silent: false, printBackground: true },
      (success) => resolve(success)
    );
  });
});

ipcMain.handle('edifice:previewPdf', async () => {
  if (!mainWindow) return false;
  const pdfBuffer = await mainWindow.webContents.printToPDF({
    printBackground: true,
    pageSize: 'A4',
    preferCSSPageSize: true,
  });
  const tmpPath = path.join(os.tmpdir(), `edifice-print-${Date.now()}.pdf`);
  fs.writeFileSync(tmpPath, pdfBuffer);
  const errMsg = await shell.openPath(tmpPath);
  if (errMsg) {
    throw new Error(errMsg);
  }
  return true;
});

ipcMain.handle('edifice:savePdf', async () => {
  if (!mainWindow) return null;
  const pdfBuffer = await mainWindow.webContents.printToPDF({
    printBackground: true,
    pageSize: 'A4',
    preferCSSPageSize: true,
  });
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'حفظ ملف الطباعة PDF',
    defaultPath: `edifice-cards-${new Date().toISOString().slice(0, 10)}.pdf`,
    filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
  });
  if (result.canceled || !result.filePath) return null;
  fs.writeFileSync(result.filePath, pdfBuffer);
  return result.filePath;
});

app.whenReady().then(createWindow);

app.on('window-all-closed', async () => {
  if (serverHandle) {
    await serverHandle.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

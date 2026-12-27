import { app, dialog, ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { failure } from './download-file';
import { within, regularFile } from './download-path';
import { download, stopDownload, pauseDownloads } from './download-engine';

const io = fs.promises;
let registered = false;

export function getDefaultDownloadDir() {
  return path.join(app.getPath('music'), 'YesPlayMusic');
}

export function registerDownloader(win, store) {
  if (registered) return;
  registered = true;
  const roots = new Set(
    [
      getDefaultDownloadDir(),
      ...(store.get('downloadFolders') || []),
      store.get('settings.downloadPath'),
    ].filter(p => p && path.isAbsolute(p))
  );
  function rootFor(dir) {
    if (!dir) return getDefaultDownloadDir();
    if (!roots.has(dir)) throw failure('permission');
    return dir;
  }
  function handle(channel, fn) {
    ipcMain.handle(channel, async (event, arg) => {
      if (event.sender !== win.webContents) throw failure('permission');
      return fn(arg);
    });
  }
  handle('choose-download-dir', async dir => {
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: roots.has(dir) ? dir : getDefaultDownloadDir(),
    });
    if (result.canceled || !result.filePaths.length) return null;
    const folder = result.filePaths[0];
    roots.add(folder);
    store.set('downloadFolders', Array.from(roots));
    return folder;
  });
  handle('get-download-default-dir', getDefaultDownloadDir);
  handle('open-download-dir', async dir => {
    const root = rootFor(dir);
    await io.mkdir(root, { recursive: true });
    if (await shell.openPath(root)) throw failure('permission');
  });
  handle('locate-download', async ({ file, dir }) => {
    if (
      !/\.(mp3|flac)$/i.test(file) ||
      !within(rootFor(dir), file) ||
      !(await regularFile(file))
    )
      throw failure('changed');
    shell.showItemInFolder(file);
  });
  handle('download-track', task => {
    const progress = data => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed())
        win.webContents.send('download-progress', { taskId: task.id, ...data });
    };
    let root;
    try {
      root = rootFor(task.options.dir);
    } catch {
      return { status: 'failed', reason: 'permission' };
    }
    return download(
      task,
      root,
      progress,
      store.get('settings.proxyConfig') || task.proxy
    );
  });
  ipcMain.on('cancel-download', (event, id, pause) => {
    if (event.sender === win.webContents) stopDownload(id, pause);
  });
  win.webContents.on(
    'did-start-navigation',
    (event, url, inPlace, mainFrame) => {
      if (inPlace || !mainFrame) return;
      pauseDownloads();
    }
  );
}

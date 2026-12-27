import { app, dialog, ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { Worker } from 'worker_threads';
import {
  downloadToFile,
  fetchBuffer,
  discardPartial,
  Transfer,
  failure,
} from './download-file';
import {
  destination,
  within,
  regularFile,
  selectTarget,
  publish,
  matchesSnapshot,
} from './download-path';
import { meetsQuality } from '../utils/downloadQuality';

const io = fs.promises;
const active = new Map();
const covers = new Map();
const pending = new Map();
let worker;
let serial = 0;
let registered = false;

function inspect(args) {
  if (!worker) {
    const dir = __dirname.replace(/\.asar$/, '.asar.unpacked');
    worker = new Worker(path.join(dir, 'download-worker.js'));
    worker.on('message', ({ id, info, reason, code }) => {
      const job = pending.get(id);
      pending.delete(id);
      if (reason) job.reject(Object.assign(failure(reason), { code }));
      else job.resolve(info);
    });
    worker.on('error', error =>
      console.warn('[download worker]', error.message)
    );
    worker.once('exit', () => {
      worker = null;
      for (const job of pending.values()) job.reject(failure('worker'));
      pending.clear();
    });
  }
  const id = ++serial;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...args, id });
  });
}

export function getDefaultDownloadDir() {
  return path.join(app.getPath('music'), 'YesPlayMusic');
}

async function coverFor(task, proxy, control) {
  const url = new URL(task.picUrl);
  const size = task.options.cover;
  url.searchParams.set('param', size + 'y' + size);
  const key = url.href;
  // 相同专辑共享请求，最后一位使用者取消时中断连接。
  let entry = covers.get(key);
  if (!entry) {
    const shared = new Transfer();
    entry = { shared, users: 0, done: false };
    entry.promise = fetchBuffer(key, proxy, shared).then(
      data => {
        entry.done = true;
        let bytes = 0;
        entry.bytes = data.length;
        for (const item of covers.values()) bytes += item.bytes || 0;
        for (const [id, item] of covers) {
          if (bytes <= 24 * 1024 * 1024) break;
          if (item.done) {
            bytes -= item.bytes;
            covers.delete(id);
          }
        }
        return data;
      },
      error => {
        if (covers.get(key) === entry) covers.delete(key);
        throw error;
      }
    );
    covers.set(key, entry);
  }
  entry.users++;
  let off;
  try {
    return await Promise.race([
      entry.promise,
      new Promise((_, reject) => {
        off = control.listen(() => reject(failure(control.stopped)));
      }),
    ]);
  } finally {
    if (off) off();
    entry.users--;
    if (!entry.users && !entry.done) {
      covers.delete(key);
      entry.shared.stop('cancelled');
    }
  }
}

function describe(error) {
  if (['ENOSPC', 'EDQUOT'].includes(error.code)) return failure('space');
  if (['EACCES', 'EROFS', 'EPERM'].includes(error.code))
    return failure('permission');
  if (
    ['EEXIST', 'ENAMETOOLONG', 'ENOTDIR', 'EINVAL', 'EISDIR'].includes(
      error.code
    )
  )
    return failure('conflict');
  if (error.reason) return error;
  if (
    error.syscall &&
    /^(open|read|write|mkdir|copyfile|stat|link|unlink|rename)$/.test(
      error.syscall
    )
  )
    return failure('disk');
  return failure('network', true);
}

async function safeDirectory(root, dir) {
  await io.mkdir(root, { recursive: true });
  const realRoot = await io.realpath(root);
  let current = root;
  for (const folder of path
    .relative(root, dir)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, folder);
    await io.mkdir(current, { recursive: true });
    if (!within(realRoot, await io.realpath(current)))
      throw failure('permission');
  }
}

// 在主进程串行执行最后的冲突检查与发布，网络和标签处理仍可并行。
let publishing = Promise.resolve();
function exclusive(fn) {
  const result = publishing.then(fn);
  publishing = result.catch(() => {});
  return result;
}

// 每个任务独占一个目录。恢复或清理前验证任务标记，不接管已有的同名文件。
async function workspace(root, task) {
  const folder = path.join(root, '.ypm-' + task.id);
  const owner = path.join(folder, 'owner');
  const marker = task.id + '-' + task.trackId;
  if (!task.discard) {
    try {
      await io.mkdir(folder, { mode: 0o700 });
      await io.writeFile(owner, marker, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const stat = await io.lstat(folder);
  if (
    !stat.isDirectory() ||
    !(await regularFile(owner)) ||
    (await io.readFile(owner, 'utf8')) !== marker
  )
    throw failure('conflict');
  return path.join(folder, 'audio.part');
}

async function cleanWorkspace(partial) {
  const folder = path.dirname(partial);
  await discardPartial(partial);
  for (const type of ['mp3', 'flac']) {
    await io.unlink(partial + '.' + type).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  await io.unlink(path.join(folder, 'owner'));
  await io.rmdir(folder);
}

async function download(task, root, progress, proxy) {
  const { id, trackId, source, options, repair } = task;
  if (
    !/^[a-f0-9]{32}$/.test(id) ||
    !Number.isSafeInteger(trackId) ||
    active.has(id)
  )
    return { status: 'failed', reason: 'conflict' };
  const control = new Transfer();
  active.set(id, control);
  let partial,
    tagged,
    keep = false;
  const warnings = [];
  try {
    if (task.discard) {
      partial = await workspace(root, task);
      return { status: 'cancelled' };
    }
    const dest = destination(root, task);
    await safeDirectory(root, dest.directory);
    partial = await workspace(root, task);
    control.check();
    let input = partial;
    if (repair) {
      input = task.path;
      if (
        path.dirname(input) !== dest.directory ||
        !/\.(mp3|flac)$/i.test(input) ||
        !matchesSnapshot(await regularFile(input), task)
      )
        throw failure('changed');
    } else {
      const known = task.known;
      if (
        known &&
        path.dirname(known.path) === dest.directory &&
        matchesSnapshot(await regularFile(known.path), known) &&
        meetsQuality(known.quality, source.quality) &&
        meetsQuality(source.quality, known.quality)
      ) {
        const previous = await inspect({
          filePath: known.path,
          duration: task.duration,
        }).catch(() => null);
        control.check();
        if (previous && (!previous.trackId || previous.trackId === trackId))
          return finish(known.path, previous, 'exists', []);
      }
      progress({ status: 'downloading' });
      await downloadToFile(source, partial, {
        control,
        proxy,
        limit: Math.max(0, Number(task.limit) || 0) * 1024,
        onProgress: data => progress({ ...data, status: 'downloading' }),
      });
    }
    control.check();
    progress({ status: 'checking' });
    const info = await inspect({ filePath: input, duration: task.duration });
    if (
      !repair &&
      !options.fallback &&
      !meetsQuality(info.quality, options.quality)
    )
      throw failure('quality');
    control.check();
    let output = input;
    if (options.tags) {
      let cover;
      if (options.cover && task.picUrl) {
        progress({ status: 'cover' });
        try {
          cover = await coverFor(task, proxy, control);
        } catch {
          warnings.push('coverFailed');
        }
      }
      control.check();
      progress({ status: 'tagging' });
      tagged = partial + '.' + info.type;
      // 仅处理本任务生成的临时副本，始终保留未经改写的音频。
      try {
        await io.unlink(tagged).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        await inspect({
          filePath: input,
          duration: info.duration,
          output: tagged,
          meta: {
            ...task,
            source: undefined,
            cover,
            lyrics: options.lyricsMode === 'file' ? '' : task.lyrics,
          },
        });
        output = tagged;
      } catch (error) {
        if (error.code === 'ENOSPC') throw error;
        warnings.push('tagsFailed');
      }
    }
    control.check();
    return await exclusive(async () => {
      control.check();
      let file = input;
      if (!repair) {
        const target = await selectTarget(
          dest,
          task,
          info,
          inspect,
          task.known
        );
        control.check();
        file = target.file;
        if (target.exists) return finish(file, info, 'exists', []);
        control.committing = true;
        await publish(output, file);
      } else {
        if (!matchesSnapshot(await regularFile(input), task))
          throw failure('changed');
        control.check();
        control.committing = true;
        if (output !== input) await io.rename(output, input);
      }
      if (task.lyricWarning) warnings.push('lyricsFailed');
      if (task.lyrics && options.lyricsMode !== 'embed') {
        const lrc = file.slice(0, -path.extname(file).length) + '.lrc';
        try {
          await io.writeFile(lrc, task.lyrics, { flag: 'wx' });
        } catch (error) {
          if (error.code !== 'EEXIST') warnings.push('lyricsFailed');
        }
      }
      return finish(file, info, 'done', warnings);
    });
  } catch (error) {
    const issue = describe(error);
    keep =
      control.stopped === 'paused' ||
      (!control.stopped &&
        (issue.retryable || ['space', 'permission'].includes(issue.reason)));
    if (control.stopped) return { status: control.stopped };
    return {
      status: 'failed',
      reason: issue.reason,
      retryable: !!issue.retryable,
    };
  } finally {
    if (partial && !keep) await cleanWorkspace(partial).catch(() => {});
    else if (tagged) await io.unlink(tagged).catch(() => {});
    active.delete(id);
  }
}

async function finish(file, info, status, warnings) {
  const stat = await io.stat(file);
  return {
    status,
    path: file,
    bytes: stat.size,
    mtime: stat.mtimeMs,
    info,
    warnings,
  };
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
    if (event.sender === win.webContents && active.has(id))
      active.get(id).stop(pause ? 'paused' : 'cancelled');
  });
  win.webContents.on(
    'did-start-navigation',
    (event, url, inPlace, mainFrame) => {
      if (inPlace || !mainFrame) return;
      for (const control of active.values()) control.stop('paused');
    }
  );
}

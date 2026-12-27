// Android 内置 Node 服务只在应用私有目录内准备音频，用户目录的访问和发布由原生层负责。
import fs from 'fs';
import path from 'path';
import { timingSafeEqual } from 'crypto';
import { download, inspect, describe } from './download-engine';
import { destination, regularFile, matchesSnapshot } from './download-path';
import { Transfer, failure } from './download-file';

const io = fs.promises;
const origin = 'https://localhost';
const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const validTrack = trackId => Number.isSafeInteger(trackId) && trackId > 0;
const failed = reason => ({ status: 'failed', reason });
const stagedFiles = [
  'audio.mp3',
  'audio.flac',
  'audio.lrc',
  'repair.mp3',
  'repair.flac',
  'repair.lrc',
];
const records = ['finished.json', 'finished.next'];

async function statOf(file) {
  const stat = await regularFile(file);
  if (stat && stat.nlink !== 1) throw failure('conflict');
  return stat;
}

async function directory(root, task, create) {
  const folder = path.join(root, task.id);
  if (create) await io.mkdir(folder, { recursive: true, mode: 0o700 });
  let stat;
  try {
    stat = await io.lstat(folder);
  } catch (error) {
    if (error.code === 'ENOENT' && !create) return null;
    throw error;
  }
  if (!stat.isDirectory() || !(await io.lstat(root)).isDirectory())
    throw failure('permission');
  const owner = path.join(folder, 'owner');
  const identity = task.id + '-' + task.trackId;
  if (await statOf(owner)) {
    if ((await io.readFile(owner, 'utf8')) !== identity)
      throw failure('conflict');
  } else {
    // 修复标签时，原生层会先建立目录并放入私有副本。
    const names = await io.readdir(folder);
    if (
      names.some(name => !/^repair\.(mp3|flac)$/.test(name)) ||
      (names.length && !task.repair && !task.discard)
    )
      throw failure('conflict');
    if (!create && !task.discard) return null;
    await io.writeFile(owner, identity, { flag: 'wx' });
  }
  return folder;
}

async function removePrivateFile(file) {
  if (await statOf(file)) await io.unlink(file);
}

async function release(root, task) {
  const folder = await directory(root, task, false);
  if (!folder) return;
  const workspace = path.join(folder, '.ypm-' + task.id);
  try {
    if (!(await io.lstat(workspace)).isDirectory()) throw failure('conflict');
    // 普通 release 不丢弃断点，只有用户取消或清除失败记录才清理。
    if (!task.discard && !(await statOf(path.join(folder, 'finished.json'))))
      return;
    const result = await download({ ...task, discard: true }, folder);
    if (result.status !== 'cancelled') throw failure('conflict');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  for (const name of [...records, ...stagedFiles])
    await removePrivateFile(path.join(folder, name));
  const entries = await io.readdir(folder);
  if (entries.length !== 1 || entries[0] !== 'owner') throw failure('conflict');
  await io.unlink(path.join(folder, 'owner'));
  await io.rmdir(folder);
}

function outputName(task, type) {
  const { directory: dir, stem } = destination('', task);
  return path.join(dir, stem + '.' + type);
}

// 进程可能在文件完成后、原生层发布前中断。仅凭固定文件名和当前任务标记重建路径，
// 不从磁盘记录或 WebView 参数中信任任何外部路径，也不保存临时下载链接。
async function recover(folder, task) {
  const record = path.join(folder, 'finished.json');
  const saved = (await statOf(record))
    ? JSON.parse(await io.readFile(record, 'utf8'))
    : null;
  if (
    saved &&
    (saved.quality !== task.options.quality || saved.repair !== !!task.repair)
  )
    throw failure('conflict');
  const stem = task.repair ? 'repair' : 'audio';
  for (const type of ['flac', 'mp3']) {
    const file = path.join(folder, stem + '.' + type);
    const stat = await statOf(file);
    if (!stat) continue;
    if (!saved && task.repair) {
      if (
        task.path !== file ||
        task.bytes !== stat.size ||
        Math.trunc(task.mtime) !== Math.trunc(stat.mtimeMs)
      )
        throw failure('changed');
      // Java lastModified 使用整数毫秒，后续由共用引擎检查精确的文件时间。
      task.mtime = stat.mtimeMs;
      return null;
    }
    if (saved && !matchesSnapshot(stat, saved)) throw failure('changed');
    const info = await inspect({ filePath: file, duration: task.duration });
    if (info.type !== type || (info.trackId && info.trackId !== task.trackId))
      throw failure('changed');
    return {
      status: 'done',
      path: file,
      bytes: stat.size,
      mtime: stat.mtimeMs,
      info,
      warnings: saved?.warnings || [],
    };
  }
  if (saved || task.repair) throw failure('changed');
  return null;
}

async function prepare(root, task, job) {
  const folder = await directory(root, task, true);
  const { control } = job;
  control.check();
  let result = await recover(folder, task);
  control.check();
  if (!result) {
    result = await download(
      task,
      folder,
      p => Object.assign(job.progress, p),
      task.proxy,
      { control, staging: true }
    );
    if (result.status !== 'done') return result;
  }
  control.committing = true;
  const { bytes, mtime, info, warnings } = result;
  result.relativePath = outputName(task, info.type);
  const lyrics = path.join(folder, (task.repair ? 'repair' : 'audio') + '.lrc');
  if (await statOf(lyrics)) result.lyricsPath = lyrics;
  const marker = path.join(folder, 'finished.json');
  if (!(await statOf(marker))) {
    const pending = path.join(folder, 'finished.next');
    await removePrivateFile(pending);
    await io.writeFile(
      pending,
      JSON.stringify({
        bytes,
        mtime,
        warnings,
        quality: task.options.quality,
        repair: !!task.repair,
      }),
      { flag: 'wx' }
    );
    await io.rename(pending, marker);
  }
  return result;
}

function errorResult(error) {
  const issue = describe(error);
  if (['paused', 'cancelled'].includes(issue.reason))
    return { status: issue.reason };
  return { ...failed(issue.reason), retryable: !!issue.retryable };
}

function createQueue(root) {
  const jobs = new Map();
  return async (action, task) => {
    const { id, trackId } = task;
    if (!validId(id)) return failed('conflict');
    const previous = jobs.get(id);
    if (previous && trackId !== undefined && previous.trackId !== trackId)
      return failed('conflict');
    if (action === 'progress')
      return (
        previous?.result ||
        (previous
          ? { status: 'running', progress: previous.progress }
          : { ...failed('network'), retryable: true })
      );
    if (action === 'stop') {
      if (!previous) return { status: 'cancelled' };
      previous.control.stop(task.pause === true ? 'paused' : 'cancelled');
      return previous.result || { status: 'running' };
    }
    if (!validTrack(trackId)) return failed('conflict');
    if (action === 'release' || task.discard) {
      if (previous && !previous.result) return failed('conflict');
      const lock = {
        trackId,
        control: new Transfer(),
        progress: {},
        releasing: true,
      };
      jobs.set(id, lock);
      try {
        await release(root, task);
      } finally {
        jobs.delete(id);
      }
      return { status: task.discard ? 'cancelled' : 'released' };
    }
    if (previous && !previous.result)
      return previous.releasing ? failed('conflict') : { status: 'running' };
    if (
      !task.options ||
      !task.batch ||
      !Array.isArray(task.artists) ||
      !Array.isArray(task.albumArtists) ||
      (!task.repair && !task.source?.url)
    )
      return failed('conflict');
    const job = {
      trackId,
      control: new Transfer(),
      progress: {
        status: task.repair ? 'checking' : 'downloading',
        received: 0,
        total: task.source?.size || 0,
      },
    };
    jobs.set(id, job);
    task.known = null;
    task.options.dir = '';
    prepare(root, task, job)
      .catch(errorResult)
      .then(async result => {
        if (result.status === 'cancelled') {
          await release(root, { id, trackId, discard: true }).catch(() => {});
        }
        job.result = result;
        // 已完成的记录写入私有目录，轮询结果在内存中只短期保存。
        setTimeout(() => {
          if (jobs.get(id) === job) jobs.delete(id);
        }, 10 * 60 * 1000).unref();
      });
    return { status: 'running' };
  };
}

export function registerDownloads(app, express) {
  const { YPM_DOWNLOAD_ROOT: root, YPM_DOWNLOAD_TOKEN: token } = process.env;
  const handle =
    token && root && path.isAbsolute(root) ? createQueue(root) : null;
  const expected = Buffer.from('Bearer ' + token);
  app.use(
    '/ypm-download',
    (req, res, next) => {
      if (
        req.socket.remoteAddress !== '127.0.0.1' ||
        req.headers.origin !== origin
      )
        return res.sendStatus(403);
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type'
      );
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'OPTIONS') return res.status(204).end();
      if (req.method !== 'POST') return res.sendStatus(405);
      if (!handle) return res.sendStatus(503);
      const supplied = Buffer.from(req.headers.authorization || '');
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      )
        return res.sendStatus(401);
      if (!req.is('application/json')) return res.sendStatus(415);
      return next();
    },
    express.json({ limit: '2mb' }),
    async (req, res) => {
      if (!['/start', '/progress', '/stop', '/release'].includes(req.path))
        return res.sendStatus(404);
      try {
        return res.json(await handle(req.path.slice(1), req.body || {}));
      } catch (error) {
        return res.json(errorResult(error));
      }
    }
  );
}

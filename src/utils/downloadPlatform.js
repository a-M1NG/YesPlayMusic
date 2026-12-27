import { Capacitor, registerPlugin } from '@capacitor/core';
import { meetsQuality } from './downloadQuality';

const storage = registerPlugin('DownloadStorage');
const desktop =
  process.env.IS_ELECTRON === true
    ? window.require('electron').ipcRenderer
    : null;
const android =
  Capacitor.getPlatform() === 'android' &&
  Capacitor.isPluginAvailable('DownloadStorage');
export const supportsDownloads = Boolean(desktop || android);

const endpoint = 'http://127.0.0.1:3000/ypm-download/';
const jobs = new Map();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const folderLabel = 'ypm-download-folder:';
let progressListener;
let choosing;
function failed(reason, retryable = false) {
  return Object.assign(Error(reason), { reason, retryable });
}

export function displayDirectory(dir) {
  if (!android || !dir?.startsWith('content://')) return dir;
  const label = localStorage.getItem(folderLabel + dir);
  if (label) return label;
  const last = dir.split('/').pop();
  try {
    return decodeURIComponent(last).replace(/^primary:/, '');
  } catch {
    return last;
  }
}

export async function nativeAudioSource(path) {
  if (!android || !path?.startsWith('content://')) return null;
  try {
    const { exists } = await storage.exists({ path });
    return exists ? Capacitor.convertFileSrc(path) : null;
  } catch {
    return null;
  }
}

async function choose(dir) {
  const picked = await storage.chooseDirectory({ dir });
  if (picked.cancelled || !picked.dir) return null;
  localStorage.setItem(folderLabel + picked.dir, picked.name);
  return picked.dir;
}

export async function ensureDirectory(dir) {
  if (!android || dir) return dir;
  const { requiresPicker } = await storage.getDefaultDirectory();
  if (!requiresPicker) return '';
  if (!choosing)
    choosing = choose('').finally(() => {
      choosing = null;
    });
  return choosing;
}

// 不经通用音乐接口拦截器，任务地址、鉴权和文件路径只交给应用内的服务。
async function request(session, action, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(endpoint + action, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      headers: {
        Authorization: 'Bearer ' + session.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok)
      throw failed(
        res.status === 403 ? 'permission' : 'network',
        res.status !== 403
      );
    return await res.json();
  } catch (e) {
    throw e.reason ? e : failed('network', true);
  } finally {
    clearTimeout(timer);
  }
}

async function transfer(task) {
  const { id, trackId, known, options, source } = task;
  const identity = { id, trackId };
  if (task.discard)
    return request(await storage.getSession(), 'release', {
      ...identity,
      discard: true,
    });
  if (jobs.has(id)) throw failed('conflict');
  const job = { session: null, stop: null, started: false, committing: false };
  jobs.set(id, job);
  const release = discard =>
    request(job.session, 'release', { ...identity, discard }).catch(() => {});
  try {
    const session = await storage.getSession();
    job.session = session;
    if (job.stop) {
      if (job.stop === 'cancelled') await release(true);
      return { status: job.stop };
    }
    if (
      !task.repair &&
      known?.info &&
      meetsQuality(known.quality, source.quality) &&
      meetsQuality(source.quality, known.quality)
    ) {
      const result = await storage.exists(known);
      if (result.exists) return { ...known, status: 'exists', warnings: [] };
    }
    const work = { ...task, known: null, options: { ...options, dir: '' } };
    if (task.repair) {
      if (
        !/^[a-f0-9]{32}$/.test(id) ||
        !['mp3', 'flac'].includes(task.info?.type)
      )
        throw failed('changed');
      await release(true);
      const temp = await storage.stage({
        path: task.path,
        bytes: task.bytes,
        mtime: task.mtime,
        source: session.root + '/' + id + '/repair.' + task.info.type,
      });
      Object.assign(work, {
        path: temp.source,
        bytes: temp.bytes,
        mtime: temp.mtime,
      });
    }
    if (job.stop) {
      // 标签修复的副本可从系统目录再次取得。普通暂停任务保留下载断点。
      if (task.repair || job.stop === 'cancelled') await release(true);
      return { status: job.stop };
    }
    let state = await request(session, 'start', work);
    job.started = true;
    if (job.stop) await stop(job, id);
    while (state.status === 'running') {
      if (state.progress)
        progressListener?.(null, { ...state.progress, taskId: id });
      await delay(220);
      state = await request(session, 'progress', identity);
    }
    if (state.status !== 'done') return state;
    if (job.stop) {
      if (job.stop === 'cancelled') await release(true);
      return { status: job.stop };
    }
    job.committing = true;
    progressListener?.(null, { taskId: id, status: 'saving' });
    const saved = await storage.publish({
      trackId,
      dir: options.dir,
      source: state.path,
      relativePath: state.relativePath,
      quality: state.info.quality,
      lyricsSource: state.lyricsPath || undefined,
      repair: task.repair,
      path: task.path,
      bytes: task.bytes,
      mtime: task.mtime,
    });
    await release(false);
    return {
      ...saved,
      info: state.info,
      warnings: [
        ...new Set([...(state.warnings || []), ...(saved.warnings || [])]),
      ],
    };
  } catch (error) {
    if (task.repair && job.session && !job.started) await release(true);
    if (job.stop && !job.committing) return { status: job.stop };
    const reason = [
      'permission',
      'space',
      'changed',
      'conflict',
      'disk',
      'incomplete',
    ].includes(error.code)
      ? error.code
      : error.reason || 'disk';
    throw failed(reason, error.retryable);
  } finally {
    jobs.delete(id);
  }
}

function stop(job, id) {
  return request(job.session, 'stop', {
    id,
    pause: job.stop === 'paused',
  }).catch(() => {});
}

const mobile = {
  on(channel, listener) {
    if (channel === 'download-progress') progressListener = listener;
  },
  send(channel, id, pause) {
    const job = jobs.get(id);
    if (channel !== 'cancel-download' || !job || job.committing) return;
    job.stop = pause ? 'paused' : 'cancelled';
    if (job.started) stop(job, id);
  },
  async invoke(channel, arg) {
    switch (channel) {
      case 'choose-download-dir':
        return choose(arg);
      case 'get-download-default-dir':
        return (await storage.getDefaultDirectory()).name;
      case 'locate-download':
        return storage.locate({ path: arg.file });
      case 'open-download-dir':
        return storage.openDirectory({ dir: arg });
      case 'download-track':
        return transfer(arg);
      default:
        throw failed('unavailable');
    }
  },
};
export const downloadTransport = desktop || (android ? mobile : null);

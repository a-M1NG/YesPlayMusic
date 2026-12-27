import Vue from 'vue';
import Dexie from 'dexie';
import store from '@/store';
import locale from '@/locale';
import { isAccountLoggedIn } from './auth';
import {
  resolveDownload,
  downloadDetails,
  downloadLyrics,
  downloadError,
} from '@/api/download';
import {
  newTask,
  metadata,
  taskKey,
  taskOptions,
  lyricsText,
  group,
  terminal,
} from './downloadTasks';

import { downloadTransport as ipc, ensureDirectory } from './downloadPlatform';
export async function getDefaultDirectory() {
  return ipc ? ipc.invoke('get-download-default-dir') : '';
}
const settings = () => store.state.settings;
const byId = new Map();
const ready = new Set();
const missing = new Set();
const running = new Map();
const timers = new Map();
const pendingWrites = new Set();
let db, started, fetching, flushScheduled;
let firstOrder = 0,
  lastOrder = 0;
let slowUntil = 0;
let busy = false;
// 只统计本轮加入、恢复或重试的任务，历史记录不影响新批次的进度。
const batchTasks = new Set();
const paused = new Set();

export const downloads = Vue.observable({
  tasks: [],
  loaded: false,
  speed: 0,
  progress: 0,
  total: 0,
  remaining: 0,
  storageError: false,
});

function toast(key, params, link = false) {
  const text = locale.t('downloads.' + key, params);
  store.dispatch(
    'showToast',
    link
      ? { text, route: 'downloads', label: locale.t('downloads.view') }
      : text
  );
}
function storageError() {
  downloads.storageError = true;
}

// 批量保存状态变更。临时地址、登录信息、歌词内容都不会写入任务表。
function save(task) {
  if (task.status === 'paused') paused.add(task);
  else paused.delete(task);
  pendingWrites.add(task);
  if (flushScheduled) return;
  flushScheduled = true;
  Promise.resolve().then(() => {
    flushScheduled = false;
    const snapshot = Array.from(pendingWrites);
    pendingWrites.clear();
    if (snapshot.length && db) db.tasks.bulkPut(snapshot).catch(storageError);
  });
}

function queue(task) {
  batchTasks.add(task);
  task.status = task.ready ? 'queued' : 'details';
  (task.ready ? ready : missing).add(task);
  save(task);
  busy = true;
}

async function restore() {
  if (!ipc) return;
  ipc.on('download-progress', (_, data) => {
    const job = running.get(data.taskId);
    if (!job || job.stop) return;
    const { task } = job;
    task.status = data.status;
    if (data.received !== undefined) {
      const now = Date.now();
      if (job.time && now - job.time >= 180) {
        const current =
          (Math.max(0, data.received - job.bytes) * 1000) / (now - job.time);
        task.speed = task.speed ? task.speed * 0.6 + current * 0.4 : current;
      }
      job.time = now;
      job.bytes = data.received;
      task.received = data.received;
      task.total = data.total;
      if (now - (job.saved || 0) > 2000) {
        job.saved = now;
        save(task);
      }
    } else task.speed = 0;
    refreshStats();
  });
  try {
    db = new Dexie('yesplaymusic-downloads');
    db.version(1).stores({ tasks: 'id,order', files: 'key' });
    const records = await db.tasks.orderBy('order').toArray();
    for (const t of records) {
      firstOrder = Math.min(firstOrder, t.order);
      lastOrder = Math.max(lastOrder, t.order);
      byId.set(t.id, t);
      t.speed = 0;
      if (!terminal.includes(t.status)) {
        if (settings().downloadResume && t.status !== 'paused') queue(t);
        else {
          t.status = 'paused';
          batchTasks.add(t);
          save(t);
        }
      }
    }
    downloads.tasks = records;
  } catch {
    storageError();
    db = null;
  }
  downloads.loaded = true;
  store.subscribe(m => {
    if (m.type === 'updateSettings' && m.payload.key === 'downloadConcurrency')
      pump();
  });
  refreshStats();
  pump();
}

export function startDownloads() {
  if (!started) started = restore();
  return started;
}

export async function enqueue(tracks, batch = { kind: 'single' }) {
  if (!ipc) return;
  await startDownloads();
  const options = taskOptions(settings());
  try {
    const dir = await ensureDirectory(options.dir);
    if (dir === null) return;
    if (dir !== options.dir) {
      options.dir = dir;
      store.commit('updateSettings', { key: 'downloadPath', value: dir });
    }
  } catch {
    return toast('permission');
  }
  const keys = new Set(
    downloads.tasks.filter(t => !terminal.includes(t.status)).map(taskKey)
  );
  const added = [];
  let duplicates = 0;
  tracks.forEach((track, i) => {
    if (!track?.id) return;
    const task = newTask(track, options, batch, i + 1, ++lastOrder);
    const key = taskKey(task);
    if (keys.has(key)) {
      duplicates++;
      return;
    }
    keys.add(key);
    byId.set(task.id, task);
    queue(task);
    added.push(task);
  });
  if (added.length) downloads.tasks = downloads.tasks.concat(added);
  if (!added.length && !duplicates) return toast('emptySource');
  if (added.length === 1 && !duplicates && added[0].ready)
    toast('addedSong', { name: added[0].name }, true);
  else
    toast(
      duplicates ? 'addedDuplicates' : 'added',
      { count: added.length, duplicates },
      true
    );
  pump();
}

function scheduleRetry(task, error) {
  task.reason = error.reason || 'network';
  if (error.retryable && task.attempts < settings().downloadRetries) {
    task.attempts++;
    task.status = 'retrying';
    const wait = Math.min(
      60000,
      (task.reason === 'rateLimit' ? 10000 : 1500) * 2 ** (task.attempts - 1)
    );
    if (task.reason === 'rateLimit') slowUntil = Date.now() + wait;
    timers.set(
      task.id,
      setTimeout(() => {
        timers.delete(task.id);
        queue(task);
        pump();
      }, wait)
    );
  } else {
    task.status = [
      'quality',
      'login',
      'member',
      'purchase',
      'denied',
      'preview',
      'unavailable',
    ].includes(task.reason)
      ? 'skipped'
      : 'failed';
  }
  if (['space', 'permission'].includes(task.reason)) pauseAll();
  save(task);
}

async function prepare() {
  const items = [];
  for (const task of missing) {
    items.push(task);
    missing.delete(task);
    if (items.length === 100) break;
  }
  const controller = new AbortController();
  fetching = { items, controller };
  let result, error;
  try {
    const tracks = await downloadDetails(
      items.map(t => t.trackId),
      controller.signal
    );
    result = new Map(tracks.map(t => [Number(t.id), t]));
  } catch (e) {
    error = e;
  }
  for (const task of items) {
    if (task.status !== 'details' || missing.has(task)) continue;
    const track = result?.get(task.trackId);
    if (!track?.name)
      scheduleRetry(task, error || downloadError('missingDetails', true));
    else {
      Object.assign(task, metadata(track, task.batch), {
        attempts: 0,
        reason: '',
      });
      queue(task);
    }
  }
  fetching = null;
  pump();
}

async function run(job) {
  const { task, controller } = job;
  const { signal } = controller;
  task.status = 'resolving';
  task.reason = '';
  task.speed = 0;
  save(task);
  try {
    const key = taskKey(task);
    const known = db ? await db.files.get(key).catch(storageError) : null;
    const source = task.repair
      ? null
      : await resolveDownload(task, isAccountLoggedIn(), signal);
    if (source) {
      task.total = source.size;
      task.info = source.type
        ? { type: source.type, br: source.br, quality: source.quality }
        : null;
    }
    let lyrics = '',
      lyricWarning = false;
    if (task.options.lyrics !== 'off' && !signal.aborted) {
      task.status = 'lyrics';
      try {
        lyrics = lyricsText(
          await downloadLyrics(task.trackId, signal),
          task.options.lyrics
        );
        lyricWarning = !lyrics;
      } catch {
        lyricWarning = true;
      }
    }
    if (signal.aborted) throw downloadError('cancelled');
    job.sent = true;
    const result = await ipc.invoke('download-track', {
      ...task,
      source,
      known,
      lyrics,
      lyricWarning,
      limit: settings().downloadLimit,
      proxy: settings().proxyConfig,
    });
    if (result.status === 'failed')
      throw downloadError(result.reason, result.retryable);
    if (['done', 'exists'].includes(result.status)) {
      const { path, bytes, mtime, info, warnings } = result;
      Object.assign(task, {
        status: result.status,
        path,
        bytes,
        mtime,
        info,
        warnings,
        received: bytes,
        total: bytes,
        repair: false,
      });
      if (db)
        db.files
          .put({ key, path, bytes, mtime, quality: info.quality, info })
          .catch(storageError);
    } else task.status = result.status;
  } catch (error) {
    if (job.stop) task.status = job.stop;
    else scheduleRetry(task, error);
  } finally {
    task.speed = 0;
    running.delete(task.id);
    save(task);
    pump();
  }
}

// 进度事件只访问并发中的任务，列表统计只在任务状态切换时重新计算。
let completed = 0;
function refreshStats() {
  let speed = 0,
    partial = 0;
  for (const { task } of running.values()) {
    speed += task.speed;
    if (task.total) partial += Math.min(1, task.received / task.total);
  }
  downloads.speed = speed;
  downloads.progress = downloads.total
    ? Math.min(100, (100 * (completed + partial)) / downloads.total)
    : 0;
}

let wake;
function pump() {
  if (!downloads.loaded) return;
  if (Date.now() < slowUntil) {
    clearTimeout(wake);
    wake = setTimeout(pump, slowUntil - Date.now() + 10);
  }
  if (Date.now() >= slowUntil && missing.size && !fetching) prepare();
  const max = Math.max(
    1,
    Math.min(5, Number(settings().downloadConcurrency) || 2)
  );
  while (Date.now() >= slowUntil && ready.size && running.size < max) {
    const task = ready.values().next().value;
    ready.delete(task);
    const job = { task, controller: new AbortController() };
    running.set(task.id, job);
    run(job);
  }
  downloads.remaining =
    ready.size +
    missing.size +
    running.size +
    timers.size +
    (fetching?.items.filter(t => t.status === 'details').length || 0);
  downloads.total = batchTasks.size;
  completed = batchTasks.size - downloads.remaining - paused.size;
  for (const task of paused) {
    if (task.total) completed += Math.min(1, task.received / task.total);
  }
  refreshStats();
  if (busy && !downloads.remaining && !paused.size) {
    busy = false;
    const tasks = Array.from(batchTasks);
    batchTasks.clear();
    if (
      settings().downloadNotify &&
      tasks.some(t => t.status !== 'cancelled')
    ) {
      const count = tasks.filter(t => t.status === 'failed').length;
      const done = tasks.filter(t =>
        ['done', 'exists'].includes(t.status)
      ).length;
      const skipped = tasks.filter(t => t.status === 'skipped').length;
      const text = locale.t('downloads.finished', { count, done, skipped });
      if (
        document.hidden &&
        window.Notification &&
        Notification.permission === 'granted'
      )
        new Notification('YesPlayMusic', { body: text, silent: true });
      else toast('finished', { count, done, skipped }, true);
    }
  }
}

function discard(task) {
  ipc
    .invoke('download-track', {
      id: task.id,
      trackId: task.trackId,
      options: task.options,
      discard: true,
    })
    .catch(() => {});
}

function stop(task, pause) {
  if (!task || terminal.includes(task.status)) return;
  const status = pause ? 'paused' : 'cancelled';
  const job = running.get(task.id);
  if (job) {
    if (job.stop) return;
    job.stop = status;
    task.status = 'stopping';
    job.controller.abort();
    if (job.sent) ipc.send('cancel-download', task.id, pause);
    else if (!pause) discard(task);
  } else {
    ready.delete(task);
    missing.delete(task);
    clearTimeout(timers.get(task.id));
    timers.delete(task.id);
    // 移动端在下一次进度轮询前就可能接收了数据，暂停任务也要通知服务。
    if (!pause && (task.received || task.attempts || task.status === 'paused'))
      discard(task);
    task.status = status;
    save(task);
  }
}

function stopBatch(items, pause) {
  for (const t of items) stop(t, pause);
  if (fetching && fetching.items.every(t => t.status !== 'details'))
    fetching.controller.abort();
  pump();
}
export const cancelTask = id => stopBatch([byId.get(id)], false);
export const pauseTask = id => stopBatch([byId.get(id)], true);
export const pauseAll = () => stopBatch(downloads.tasks, true);
export const cancelQueued = () =>
  stopBatch(
    downloads.tasks.filter(t => group(t) === 'queued'),
    false
  );

function retry(items) {
  const retrying = new Set(items);
  const keys = new Set(
    downloads.tasks
      .filter(t => !terminal.includes(t.status) && !retrying.has(t))
      .map(taskKey)
  );
  for (const task of items) {
    if (
      !task ||
      !['paused', 'cancelled', 'failed', 'skipped', 'done'].includes(
        task.status
      )
    )
      continue;
    if (keys.has(taskKey(task))) {
      toast('duplicate');
      continue;
    }
    keys.add(taskKey(task));
    task.attempts = 0;
    task.reason = '';
    if (task.status === 'cancelled') task.received = 0;
    queue(task);
  }
  pump();
}
export const resumeAll = () =>
  retry(downloads.tasks.filter(t => t.status === 'paused'));
export const retryTask = id => retry([byId.get(id)]);
export const retryFailed = () =>
  retry(downloads.tasks.filter(t => t.status === 'failed'));
export function repairTask(id) {
  const task = byId.get(id);
  if (task?.status !== 'done') return;
  task.repair = true;
  retry([task]);
}

export function prioritize(id) {
  const task = byId.get(id);
  if (!task || !['queued', 'details'].includes(task.status)) return;
  task.order = --firstOrder;
  const queue = task.ready ? ready : missing;
  if (queue.has(task)) {
    const list = Array.from(queue);
    queue.clear();
    queue.add(task);
    list.forEach(t => queue.add(t));
  }
  downloads.tasks = [task, ...downloads.tasks.filter(t => t !== task)];
  save(task);
  pump();
}

export function canUpdateTask(task) {
  return (
    ['queued', 'details', 'paused'].includes(task.status) &&
    !task.repair &&
    !task.received
  );
}

// 用户主动应用设置时，保留已有下载进度，避免变更目录后留下无法恢复的临时文件。
export function updateWaiting() {
  const options = taskOptions(settings());
  const keys = new Set(
    downloads.tasks.filter(t => !terminal.includes(t.status)).map(taskKey)
  );
  let count = 0;
  for (const task of downloads.tasks) {
    if (!canUpdateTask(task)) continue;
    const old = taskKey(task);
    const key = taskKey({ ...task, options });
    if (old !== key && keys.has(key)) continue;
    keys.delete(old);
    keys.add(key);
    task.options = options;
    task.total = 0;
    task.info = null;
    save(task);
    count++;
  }
  toast('updated', { count }, true);
}

export async function chooseFolder(dir) {
  try {
    return await ipc.invoke('choose-download-dir', dir);
  } catch {
    toast('permission');
    return null;
  }
}
export async function changeDirectory(id) {
  const task = byId.get(id);
  if (!task) return;
  const folder = await chooseFolder(task.options.dir);
  if (
    folder &&
    folder === task.options.dir &&
    task.status === 'failed' &&
    task.reason === 'permission'
  )
    return retryTask(task.id);
  if (
    !folder ||
    folder === task.options.dir ||
    !['queued', 'paused', 'details', 'failed'].includes(task.status) ||
    task.repair
  )
    return;
  const options = { ...task.options, dir: folder };
  const key = taskKey({ ...task, options });
  if (
    downloads.tasks.some(
      t => t !== task && !terminal.includes(t.status) && taskKey(t) === key
    )
  )
    return toast('duplicate');
  discard(task);
  task.options = options;
  task.received = 0;
  save(task);
}

export function clearRecords(status) {
  const ids = [];
  downloads.tasks = downloads.tasks.filter(task => {
    if (
      !terminal.includes(task.status) ||
      (status !== 'all' && status !== task.status)
    )
      return true;
    if (task.status === 'failed') discard(task);
    byId.delete(task.id);
    pendingWrites.delete(task);
    batchTasks.delete(task);
    ids.push(task.id);
    return false;
  });
  if (db) db.tasks.bulkDelete(ids).catch(storageError);
  pump();
}

export async function openDirectory(task) {
  try {
    if (task?.path)
      await ipc.invoke('locate-download', {
        file: task.path,
        dir: task.options.dir,
      });
    else await ipc.invoke('open-download-dir', settings().downloadPath);
  } catch {
    toast(task?.path ? 'changed' : 'permission');
  }
}

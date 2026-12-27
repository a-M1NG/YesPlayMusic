import fs from 'fs';
import http from 'http';
import https from 'https';
import { URL } from 'url';
import { pipeline, Transform } from 'stream';
import { promisify } from 'util';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';

const pipe = promisify(pipeline);
const io = fs.promises;
const coverLimit = 10 * 1024 * 1024;
const timeout = 30000;
export function failure(reason, retryable = false) {
  return Object.assign(new Error(reason), { reason, retryable });
}

// Electron 13 内置的 Node 14.16 没有 AbortController。
export class Transfer {
  constructor() {
    this.callbacks = new Set();
  }
  check() {
    if (this.stopped) throw failure(this.stopped);
  }
  stop(reason) {
    if (this.committing || this.stopped) return;
    this.stopped = reason;
    for (const fn of this.callbacks) fn();
  }
  listen(fn) {
    this.check();
    this.callbacks.add(fn);
    return () => this.callbacks.delete(fn);
  }
}

function proxyAgent(url, proxy) {
  if (
    !proxy ||
    !['HTTP', 'HTTPS'].includes(proxy.protocol) ||
    !proxy.server ||
    !proxy.port
  )
    return;
  const server =
    proxy.protocol.toLowerCase() + '://' + proxy.server + ':' + proxy.port;
  return url.protocol === 'https:'
    ? new HttpsProxyAgent(server)
    : new HttpProxyAgent(server);
}

function request(url, headers, proxy, control) {
  return new Promise((resolve, reject) => {
    control.check();
    const client = url.protocol === 'https:' ? https : http;
    const req = client.get(
      url,
      { headers, agent: proxyAgent(url, proxy) },
      res => {
        clearTimeout(timer);
        // 保留响应错误，pipeline 也会在连接中断时收到错误。
        res.on('error', () => {});
        res.once('close', dispose);
        resolve(res);
      }
    );
    const timer = setTimeout(
      () => req.destroy(failure('timeout', true)),
      timeout
    );
    const dispose = control.listen(() => req.destroy(failure(control.stopped)));
    req.setTimeout(timeout, () => req.destroy(failure('timeout', true)));
    req.on('error', error => {
      clearTimeout(timer);
      dispose();
      reject(error);
    });
    req.once('close', () => {
      clearTimeout(timer);
      dispose();
    });
  });
}

async function openStream(address, headers, proxy, control) {
  let base;
  for (let i = 0; i <= 5; i++) {
    let url;
    try {
      url = new URL(address, base);
    } catch {
      throw failure('invalidUrl');
    }
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw failure('invalidUrl');
    const res = await request(url, headers, proxy, control);
    const status = res.statusCode;
    if (status === 200 || status === 206 || status === 416) return res;
    res.destroy();
    if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
      base = url;
      address = res.headers.location;
      continue;
    }
    if ([401, 403, 404, 410].includes(status)) throw failure('expired', true);
    if (status === 429) throw failure('rateLimit', true);
    throw failure('network', status >= 500 || status === 408);
  }
  throw failure('invalidUrl');
}

// 多个任务共用一个限速时间表。每个分块只在实际写入时更新进度。
let availableAt = 0;
function meter(control, limit, report) {
  return new Transform({
    transform(chunk, enc, done) {
      if (control.stopped) return done(failure(control.stopped));
      const now = Date.now();
      const delay = limit ? Math.max(0, availableAt - now) : 0;
      if (limit) availableAt = now + delay + (chunk.length * 1000) / limit;
      const finish = () => {
        report(chunk.length);
        done(null, chunk);
      };
      if (!delay) return finish();
      const cleanup = () => {
        clearTimeout(timer);
        dispose();
      };
      const timer = setTimeout(() => {
        this.removeListener('close', cleanup);
        dispose();
        finish();
      }, delay);
      const dispose = control.listen(() => {
        clearTimeout(timer);
        dispose();
        done(failure(control.stopped));
      });
      this.once('close', cleanup);
    },
  });
}

export async function downloadToFile(
  source,
  partial,
  { control, proxy, limit, onProgress }
) {
  const sidecar = partial + '.json';
  const expected = Number(source.size) || 0;
  let offset = 0,
    validator;
  try {
    const record = JSON.parse(await io.readFile(sidecar, 'utf8'));
    const stat = await io.lstat(partial);
    if (
      stat.isFile() &&
      stat.nlink === 1 &&
      record.size === expected &&
      record.quality === source.quality &&
      record.validator &&
      stat.size > 0 &&
      stat.size < expected
    ) {
      offset = stat.size;
      validator = record.validator;
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  // 只有同一个实体的剩余区间才能追加。服务器忽略 Range 时重新接收完整文件。
  let res = await openStream(
    source.url,
    offset ? { Range: 'bytes=' + offset + '-', 'If-Range': validator } : {},
    proxy,
    control
  );
  if (
    res.statusCode === 416 ||
    (res.statusCode === 206 &&
      (!offset ||
        res.headers['content-range'] !==
          'bytes ' + offset + '-' + (expected - 1) + '/' + expected ||
        (res.headers.etag && res.headers.etag !== validator)))
  ) {
    res.destroy();
    offset = 0;
    res = await openStream(source.url, {}, proxy, control);
  }
  if (res.statusCode === 200) offset = 0;
  else if (res.statusCode !== 206 || !offset) {
    res.destroy();
    throw failure('incomplete', true);
  }
  const length = Number(res.headers['content-length']) || 0;
  const total = length ? length + offset : expected;
  let received = offset,
    last = 0;
  try {
    if (expected && total !== expected) throw failure('incomplete', true);
    if (
      /^(text\/|application\/(json|xml))/i.test(
        res.headers['content-type'] || ''
      )
    )
      throw failure('invalidAudio');
    const etag = res.headers.etag;
    const token =
      etag && !etag.startsWith('W/') ? etag : res.headers['last-modified'];
    control.check();
    if (!offset) {
      await discardPartial(partial);
      await io.writeFile(
        sidecar,
        JSON.stringify({
          validator: token,
          size: total,
          quality: source.quality,
        }),
        { flag: 'wx' }
      );
    }
    control.check();
    const progress = meter(control, limit, bytes => {
      received += bytes;
      const now = Date.now();
      if (now - last >= 250) {
        last = now;
        onProgress({ received, total });
      }
    });
    const out = fs.createWriteStream(partial, {
      flags: offset ? 'r+' : 'wx',
      start: offset,
    });
    const dispose = control.listen(() => res.destroy(failure(control.stopped)));
    try {
      await pipe(res, progress, out);
    } finally {
      dispose();
    }
    control.check();
    if (!received || (total && received !== total) || !res.complete)
      throw failure('incomplete', true);
    onProgress({ received, total: received });
    return received;
  } finally {
    res.destroy();
  }
}

export async function discardPartial(partial) {
  for (const name of [partial, partial + '.json']) {
    try {
      await io.unlink(name);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export async function fetchBuffer(url, proxy, control) {
  const res = await openStream(url, {}, proxy, control);
  const chunks = [];
  let size = 0;
  try {
    if (
      res.statusCode !== 200 ||
      Number(res.headers['content-length']) > coverLimit
    )
      throw failure('cover');
    for await (const chunk of res) {
      size += chunk.length;
      if (size > coverLimit) throw failure('cover');
      chunks.push(chunk);
    }
    const image = Buffer.concat(chunks);
    if (
      image.readUInt16BE(0) === 0xffd8 ||
      image.readUInt32BE(0) === 0x89504e47
    )
      return image;
    throw failure('cover');
  } finally {
    res.destroy();
  }
}

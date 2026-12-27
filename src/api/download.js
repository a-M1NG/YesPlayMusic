import request from '@/utils/request';
import {
  levels,
  sourceQuality,
  qualityRank,
  meetsQuality,
} from '@/utils/downloadQuality';

export function downloadError(reason, retryable = false) {
  return Object.assign(new Error(reason), { reason, retryable });
}

function responseError(code) {
  if ([301, 401].includes(code)) return downloadError('login');
  if ([403, 405].includes(code)) return downloadError('denied');
  if (code === 404) return downloadError('unavailable');
  if ([429, 509].includes(code)) return downloadError('rateLimit', true);
  return downloadError('network', true);
}

async function query(url, params, signal) {
  if (signal.aborted) throw downloadError('cancelled');
  let result;
  try {
    result = await request({
      url,
      method: 'get',
      params,
      signal,
      downloadRequest: true,
    });
  } catch (error) {
    if (signal.aborted) throw downloadError('cancelled');
    throw responseError(
      Number(error.response?.data?.code || error.response?.status)
    );
  }
  if (!result || (result.code && Number(result.code) !== 200)) {
    throw responseError(Number(result?.code));
  }
  return result;
}

export async function downloadDetails(ids, signal) {
  const result = await query('/song/detail', { ids: ids.join(',') }, signal);
  if (!Array.isArray(result.songs)) throw downloadError('missingDetails', true);
  const permissions = new Map((result.privileges || []).map(p => [p.id, p]));
  return result.songs.map(song => ({
    ...song,
    privilege: permissions.get(song.id) || song.privilege,
  }));
}

export function downloadLyrics(id, signal) {
  return query('/lyric/new', { id }, signal);
}

async function candidate(task, anonymous, signal) {
  const {
    trackId,
    options: { quality },
  } = task;
  const params = { id: trackId, level: levels[quality], timestamp: Date.now() };
  if (anonymous) Object.assign(params, { cookie: '', noCookie: true });
  const result = await query('/song/download/url/v1', params, signal);
  const item = Array.isArray(result.data) ? result.data[0] : result.data;
  if (item?.freeTrialInfo || item?.freeTrialPrivilege?.trialOnly)
    throw downloadError('preview');
  if (item?.code && Number(item.code) !== 200)
    throw responseError(Number(item.code));
  if (!item?.url || (item.id && String(item.id) !== String(trackId))) {
    throw downloadError('unavailable');
  }
  return {
    url: item.url,
    size: Number(item.size) || 0,
    quality: sourceQuality(item),
    type: String(item.type || '').toLowerCase(),
    br: Number(item.br) || 0,
  };
}

// 只接受下载接口授予的完整文件。匿名请求失败与账号过期分别处理。
export async function resolveDownload(task, loggedIn, signal) {
  if (task.unlisted) throw downloadError('unavailable');
  let best, failure;
  for (const anonymous of loggedIn ? [true, false] : [true]) {
    try {
      const source = await candidate(task, anonymous, signal);
      if (meetsQuality(source.quality, task.options.quality)) return source;
      if (!best || qualityRank(source.quality) > qualityRank(best.quality))
        best = source;
    } catch (error) {
      if (signal.aborted || error.retryable) throw error;
      failure = error;
    }
  }
  if (best) {
    if (task.options.fallback) return best;
    throw downloadError('quality');
  }
  if (!loggedIn && failure.reason !== 'preview') throw downloadError('login');
  if (task.fee === 1 && failure.reason === 'unavailable')
    throw downloadError('member');
  if (task.fee === 4 && failure.reason === 'unavailable')
    throw downloadError('purchase');
  throw failure;
}

import fs from 'fs';
import path from 'path';
import { failure } from './download-file';
const io = fs.promises;

// 以 UTF-8 字节数限制文件名，保留编号和扩展名的空间，不截断代理对。
export function sanitizeFileName(value, budget = 180) {
  // nodejs-mobile 无 ICU 的构建不支持 Unicode 属性转义。
  const raw = String(value || '');
  const clean = (raw.normalize ? raw.normalize('NFC') : raw)
    .replace(/[\\/:*?"<>|]/g, '_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '_')
    .trim()
    .replace(/^\.+/, '');
  let result = '';
  for (const c of clean) {
    budget -= Buffer.byteLength(c);
    if (budget < 0) break;
    result += c;
  }
  result = result.replace(/[.\s]+$/, '');
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(result)
    ? '_' + result
    : result;
}

export function destination(root, task) {
  const {
    options,
    batch,
    artists,
    name,
    album,
    trackNo,
    albumArtists,
    disc,
    discCount,
    position,
  } = task;
  const artist = artists.join(', ');
  const numbered = String(trackNo || position).padStart(2, '0');
  let base = artist ? artist + ' - ' + name : name;
  if (options.template === 'titleOnly') base = name;
  if (options.template === 'titleArtist') base = name + ' - ' + artist;
  if (options.template === 'number') base = numbered + ' - ' + base;
  const folders = [];
  if (batch.kind === 'album' && options.organizeAlbums) {
    folders.push(albumArtists.join(', ') || artist, album);
    if (discCount > 1) folders.push('Disc ' + disc);
    if (options.template === 'artist') base = numbered + ' - ' + name;
  } else if (batch.kind === 'playlist' && options.organizePlaylists) {
    folders.push(batch.name);
    if (options.template === 'artist')
      base = String(position).padStart(3, '0') + ' - ' + base;
  }
  return {
    directory: path.join(
      root,
      ...folders.map(v => sanitizeFileName(v, 96)).filter(Boolean)
    ),
    stem: sanitizeFileName(base) || 'track-' + task.trackId,
  };
}

export function within(root, target) {
  const relative = path.relative(root, target);
  return (
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
  );
}

export async function regularFile(file) {
  try {
    const stat = await io.lstat(file);
    if (!stat.isFile()) throw failure('conflict');
    return stat;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function matchesSnapshot(stat, snapshot) {
  return (
    stat &&
    snapshot &&
    stat.size === snapshot.bytes &&
    stat.mtimeMs === snapshot.mtime
  );
}

export async function selectTarget(dest, task, info, inspect, known) {
  const ext = '.' + info.type;
  for (let n = 0; n <= 1000; n++) {
    const suffix = n ? ' (' + n + ')' : '';
    const file = path.join(dest.directory, dest.stem + suffix + ext);
    const stat = await regularFile(file);
    if (!stat) return { file };
    if (
      known &&
      known.path === file &&
      matchesSnapshot(stat, known) &&
      known.quality === info.quality
    )
      return { file, exists: true };
    // 同名文件可能属于另一张专辑。未能确认身份的文件始终保留。
    try {
      const previous = await inspect({
        filePath: file,
        duration: task.duration,
      });
      if (
        previous.trackId === task.trackId &&
        previous.type === info.type &&
        (info.type === 'mp3'
          ? Math.abs(previous.br - info.br) < 4000
          : previous.quality === info.quality)
      )
        return { file, exists: true };
    } catch {
      continue;
    }
  }
  throw failure('conflict');
}

// link 原子创建正式文件且绝不替换同名文件。部分移动介质不支持硬链接。
export async function publish(input, file) {
  try {
    await io.link(input, file);
  } catch (error) {
    if (
      !['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(
        error.code
      )
    )
      throw error;
    await io.copyFile(input, file, fs.constants.COPYFILE_EXCL);
  }
}

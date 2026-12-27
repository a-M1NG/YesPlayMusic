const fs = require('node:fs');
const path = require('node:path');
const envPaths = require('env-paths');

// 不运行待打包的程序。安装依赖时可以指定其他架构，不能只比较 process.arch。
function binaryArch(file, platform) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(64);
    if (fs.readSync(fd, header, 0, header.length, 0) < header.length) return;
    if (platform === 'darwin' && header.readUInt32LE(0) === 0xfeedfacf) {
      // 64 位 Mach-O。通用包由 builder 分别准备两个单架构目录后合并。
      return { 0x1000007: 'x64', 0x100000c: 'arm64' }[header.readUInt32LE(4)];
    }
    if (platform === 'linux' && header.readUInt32BE(0) === 0x7f454c46) {
      return { 3: 'ia32', 40: 'armv7l', 62: 'x64', 183: 'arm64' }[
        header.readUInt16LE(18)
      ];
    }
    if (platform === 'win32' && header.readUInt16LE(0) === 0x5a4d) {
      const offset = header.readUInt32LE(60);
      if (
        fs.readSync(fd, header, 0, 6, offset) !== 6 ||
        header.readUInt32LE(0) !== 0x4550
      )
        return;
      return { 0x14c: 'ia32', 0x8664: 'x64', 0xaa64: 'arm64' }[
        header.readUInt16LE(4)
      ];
    }
  } finally {
    fs.closeSync(fd);
  }
}

function matchesDist(dir, { platformName, arch, version }) {
  const binary = {
    darwin: 'Electron.app/Contents/MacOS/Electron',
    win32: 'electron.exe',
    linux: 'electron',
  }[platformName];
  if (!binary) return false;
  try {
    const installed = fs.readFileSync(path.join(dir, 'version'), 'utf8').trim();
    if (installed.replace(/^v/, '') !== version) return false;
    const resources =
      platformName === 'darwin'
        ? 'Electron.app/Contents/Resources'
        : 'resources';
    return (
      fs.existsSync(path.join(dir, resources, 'default_app.asar')) &&
      binaryArch(path.join(dir, binary), platformName) === arch
    );
  } catch {
    // 跳过了 Electron 安装脚本，或者本地安装不完整。
    return false;
  }
}

function findArchive(root, filename) {
  const hasArchive = dir => {
    const stat = fs.statSync(path.join(dir, filename), {
      throwIfNoEntry: false,
    });
    return stat?.isFile() && stat.size > 0;
  };
  try {
    if (hasArchive(root)) return root;
    // @electron/get 按下载来源分目录，electron-builder 要求压缩包直接位于指定目录。
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/i.test(entry.name)) continue;
      const dir = path.join(root, entry.name);
      if (hasArchive(dir)) return dir;
    }
  } catch {
    // 缓存可能尚未建立，继续检查其他位置。
  }
}

// electron-builder 23 在每个目标开始打包时同步调用。没有匹配项时交回原下载流程。
module.exports = function resolveElectronDist(target, env = process.env) {
  const { packager, platformName, arch, version } = target;
  const project = packager.projectDir;
  const dirs = [
    env.ELECTRON_OVERRIDE_DIST_PATH,
    path.join(project, 'node_modules/electron/dist'),
  ];
  for (const dir of dirs) {
    if (dir && matchesDist(dir, target)) return path.resolve(dir);
  }
  const filename = `electron-v${version}-${platformName}-${arch}.zip`;
  const caches = [
    packager.config.electronDownload?.cache,
    env.ELECTRON_CACHE,
    env.electron_config_cache,
    path.join(project, '.dev/amll/electron-cache'),
    envPaths('electron', { suffix: '' }).cache,
  ];
  for (const root of new Set(caches)) {
    if (!root) continue;
    const dir = findArchive(path.resolve(root), filename);
    if (dir) return dir;
  }
  return null;
};

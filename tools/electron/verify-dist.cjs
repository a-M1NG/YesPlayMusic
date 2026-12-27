// node --test tools/electron/verify-dist.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const { Arch } = require('builder-util');
const { normalizeOptions } = require('electron-builder/out/builder');
const {
  computeArchToTargetNamesMap,
} = require('app-builder-lib/out/targets/targetFactory');

const projectDir = path.resolve(__dirname, '../..');
const dist = path.join(projectDir, 'node_modules/electron/dist');
const archiveDir = path.join(projectDir, '.dev/amll/electron-cache');
const cache = path.resolve(projectDir, 'fixture-cache');
const version = require('electron/package.json').version;
const zip = arch => `electron-v${version}-darwin-${arch}.zip`;
const target = (arch = 'arm64', platformName = 'darwin') => ({
  platformName,
  arch,
  version,
  packager: { projectDir, config: {} },
});

// 只在被测模块内替换依赖，避免修改进程参数、项目依赖和用户的实际缓存。
function load(file, mocks, argv = []) {
  const filename = path.join(projectDir, file);
  const loadModule = createRequire(filename);
  const run = compileFunction(
    readFileSync(filename, 'utf8'),
    ['module', 'require', '__dirname', 'process'],
    { filename }
  );
  const mod = { exports: {} };
  run(mod, name => mocks[name] ?? loadModule(name), path.dirname(filename), {
    argv,
    env: {},
  });
  return mod.exports;
}

function fixture() {
  const files = new Map();
  const file = (dir, name, data = 'fixture') =>
    files.set(path.join(dir, name), Buffer.from(data));
  const fs = {
    readFileSync: name => files.get(name)?.toString(),
    existsSync: name => files.has(name),
    openSync: name => files.get(name),
    readSync: (bytes, out, start, length, position) =>
      bytes.copy(out, start, position, position + length),
    closeSync() {},
    statSync: name =>
      files.has(name)
        ? { isFile: () => true, size: files.get(name).length }
        : undefined,
    readdirSync(dir) {
      const entries = [];
      for (const name of files.keys()) {
        const parent = path.dirname(name);
        if (path.dirname(parent) === dir)
          entries.push({
            name: path.basename(parent),
            isDirectory: () => true,
          });
      }
      return entries;
    },
  };
  const resolve = load('tools/electron/resolve-dist.cjs', {
    'node:fs': fs,
    'env-paths': () => ({ cache }),
  });
  return {
    file,
    resolve: (options = target(), env = {}) => resolve(options, env),
  };
}

function installMac(file, dir = dist) {
  const executable = Buffer.alloc(64);
  executable.writeUInt32LE(0xfeedfacf);
  executable.writeUInt32LE(0x100000c, 4);
  file(dir, 'version', 'v' + version + '\n');
  file(dir, 'Electron.app/Contents/Resources/default_app.asar');
  file(dir, 'Electron.app/Contents/MacOS/Electron', executable);
}

test('优先使用匹配的本地安装，显式指定的可用目录优先于项目依赖', () => {
  const { file, resolve } = fixture();
  installMac(file);
  file(archiveDir, zip('arm64'));
  assert.equal(resolve(), dist);
  const override = path.join(projectDir, 'custom');
  installMac(file, override);
  assert.equal(
    resolve(target(), { ELECTRON_OVERRIDE_DIST_PATH: override }),
    override
  );
  file(override, 'version', '0.0.0');
  assert.equal(
    resolve(target(), { ELECTRON_OVERRIDE_DIST_PATH: override }),
    dist
  );
});

test('通用包分别选择两种架构，错版和安装不完整时使用同版本缓存', () => {
  const { file, resolve } = fixture();
  installMac(file);
  file(archiveDir, zip('x64'));
  assert.equal(resolve(target('x64')), archiveDir);
  assert.equal(resolve(target('arm64')), dist);
  file(archiveDir, zip('arm64'));
  file(dist, 'version', '0.0.0');
  assert.equal(resolve(), archiveDir);
  file(dist, 'version', version);
  file(dist, 'Electron.app/Contents/MacOS/Electron', Buffer.alloc(20));
  assert.equal(resolve(), archiveDir);
});

test('检查 Linux ELF 与 Windows PE 的目标平台及架构', () => {
  const { file, resolve } = fixture();
  const elf = Buffer.alloc(64);
  elf.writeUInt32BE(0x7f454c46);
  elf.writeUInt16LE(183, 18);
  const pe = Buffer.alloc(134);
  pe.writeUInt16LE(0x5a4d);
  pe.writeUInt32LE(128, 60);
  pe.writeUInt32LE(0x4550, 128);
  pe.writeUInt16LE(0x8664, 132);
  file(dist, 'version', version);
  file(dist, 'electron', elf);
  file(dist, 'electron.exe', pe);
  assert.equal(resolve(target('x64', 'win32')), null);
  file(dist, 'resources/default_app.asar');
  assert.equal(resolve(target('x64', 'win32')), dist);
  assert.equal(resolve(target('arm64', 'win32')), null);
  assert.equal(resolve(target('arm64', 'linux')), dist);
  assert.equal(resolve(target('x64', 'linux')), null);
  assert.equal(resolve(), null);
});

test('缓存按指定目录、环境变量、项目目录、系统缓存选择，返回 ZIP 的直接父目录', () => {
  const { file, resolve } = fixture();
  const t = target();
  const nested = path.join(cache, 'a'.repeat(64));
  file(nested, zip(t.arch));
  assert.equal(resolve(t), nested);
  file(archiveDir, zip(t.arch));
  assert.equal(resolve(t), archiveDir);
  const custom = path.join(cache, 'custom');
  file(custom, zip(t.arch));
  assert.equal(resolve(t, { electron_config_cache: custom }), custom);
  assert.equal(resolve(t, { ELECTRON_CACHE: custom }), custom);
  t.packager.config.electronDownload = { cache: archiveDir };
  assert.equal(resolve(t, { ELECTRON_CACHE: custom }), archiveDir);
});

test('无匹配项时返回 null，忽略错误版本、其他平台、空文件与未完成的分片', () => {
  const { file, resolve } = fixture();
  assert.equal(resolve(), null);
  file(archiveDir, 'electron-v0.0.0-darwin-arm64.zip');
  file(archiveDir, `electron-v${version}-linux-arm64.zip`);
  file(archiveDir, zip('arm64') + '.part1');
  file(archiveDir, zip('arm64'), Buffer.alloc(0));
  file(archiveDir, zip('x64'));
  file(path.join(cache, 'unrelated'), zip('arm64'));
  assert.equal(resolve(), null);
});

test('实际 builder 的 DMG 目标尊重指定架构，缺省保留三种架构', () => {
  for (const names of [
    [],
    ['arm64'],
    ['x64'],
    ['universal'],
    ['arm64', 'x64'],
  ]) {
    const argv = [
      'node',
      'vue-cli-service',
      'electron:build',
      '-m',
      ...names.map(name => '--' + name),
    ];
    const config = load(
      'vue.config.js',
      { './tools/amll/ensure-core-patch.cjs': () => {} },
      argv
    );
    const options = config.pluginOptions.electronBuilder.builderOptions;
    assert.equal(options.electronDist, require('./resolve-dist.cjs'));
    const args = {
      mac: [],
      ...Object.fromEntries(names.map(name => [name, true])),
    };
    const [[platform, raw]] = normalizeOptions(args).targets;
    const targets = computeArchToTargetNamesMap(
      raw,
      { platformSpecificBuildOptions: options.mac },
      platform
    );
    const expected = names.length ? names : ['x64', 'arm64', 'universal'];
    assert.deepEqual(
      [...targets.keys()].map(k => Arch[k]).sort(),
      [...expected].sort()
    );
    for (const formats of targets.values()) assert.deepEqual(formats, ['dmg']);
  }
});

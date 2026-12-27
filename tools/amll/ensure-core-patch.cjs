// vue-cli 直接启动时也检查依赖，覆盖跳过 postinstall 和 Yarn 重铺 node_modules 的情况。
const fs = require('node:fs');
const path = require('node:path');
const { parsePatchFile } = require('patch-package/dist/patch/parse');
const { executeEffects } = require('patch-package/dist/patch/apply');

function ensureCorePatch(root = path.resolve(__dirname, '../..')) {
  const pkg = 'node_modules/@applemusic-like-lyrics/core';
  const version = JSON.parse(
    fs.readFileSync(path.join(root, pkg, 'package.json'), 'utf8')
  ).version;
  const patchFile = path.join(
    root,
    'patches',
    '@applemusic-like-lyrics+core+' + version + '.patch'
  );
  const patches = parsePatchFile(fs.readFileSync(patchFile, 'utf8'));
  const pending = [];
  for (const patch of patches) {
    if (
      patch.type !== 'patch' ||
      path.dirname(patch.path).replace(/\\/g, '/') !== pkg + '/dist'
    )
      throw Error('Unexpected AMLL patch target');
    const lines = fs
      .readFileSync(path.join(root, patch.path), 'utf8')
      .split(/\r?\n/);
    let offset = 0;
    const missing = [];
    for (const hunk of patch.hunks) {
      const { original, patched } = hunk.header;
      const start = original.start + offset;
      const matches = skip => {
        let i = start - 1;
        return hunk.parts.every(
          part =>
            part.type === skip || part.lines.every(line => line === lines[i++])
        );
      };
      // 旧项目可能已应用视觉补丁。只补齐缺失的修改，遇到不认识的代码立即报错。
      if (matches('deletion')) offset += patched.length - original.length;
      else if (matches('insertion')) {
        missing.push({
          ...hunk,
          header: { ...hunk.header, original: { ...original, start } },
        });
      } else
        throw Error(
          'Unexpected AMLL code at ' +
            patch.path +
            ':' +
            start +
            '. Check the installed core version and local changes.'
        );
    }
    if (missing.length) pending.push({ ...patch, hunks: missing });
  }
  if (!pending.length) return;
  executeEffects(pending, { cwd: root, dryRun: true, bestEffort: false });
  executeEffects(pending, { cwd: root, dryRun: false, bestEffort: false });
  console.log('[AMLL] Applied missing core patches for ' + version);
}
module.exports = ensureCorePatch;
if (require.main === module) ensureCorePatch();

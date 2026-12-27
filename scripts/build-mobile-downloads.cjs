// 构建给 nodejs-mobile 18.20.4 使用的独立 CommonJS 服务与音频处理线程。
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const outdir = path.join(root, 'android/app/src/main/assets/nodejs/downloads');
const outputs = [
  ['download-service.js', 'service.cjs'],
  ['download-worker.js', 'download-worker.js'],
];
fs.mkdirSync(outdir, { recursive: true });
for (const [input, output] of outputs) {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(root, 'src/electron', input)],
    bundle: true,
    write: false,
    platform: 'node',
    target: 'node18',
    format: 'cjs',
    minify: true,
    legalComments: 'inline',
  });
  const code = outputFiles[0].text;
  if (/\\[pP]\{/.test(code) || /require\(["']electron["']\)/.test(code)) {
    throw Error('Android Node 运行时存在不兼容的依赖或正则表达式：' + output);
  }
  fs.writeFileSync(path.join(outdir, output), code);
  console.log(output, Buffer.byteLength(code), 'bytes');
}

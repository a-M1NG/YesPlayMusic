// 字体曾经被当作文本转换了换行。打包前和检查 APK 时核对 WOFF2 声明的长度。
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const apk = process.argv[2];
const entries = apk
  ? execFileSync('unzip', ['-Z1', apk], {
      encoding: 'utf8',
      maxBuffer: 8 << 20,
    }).split(/\r?\n/)
  : [];

for (const weight of ['Regular', 'Semibold']) {
  const name = 'PingFangSC-' + weight;
  let data;
  if (apk) {
    const pattern = new RegExp(
      '^assets/public/fonts/' + name + '(?:\\.[^./]+)?\\.woff2$'
    );
    const matches = entries.filter(file => pattern.test(file));
    if (matches.length !== 1)
      throw new Error(`APK 中应有一份 ${name}，实际有 ${matches.length} 份`);
    data = execFileSync('unzip', ['-p', apk, matches[0]], {
      maxBuffer: 32 << 20,
    });
  } else {
    data = fs.readFileSync(
      path.join(__dirname, '../../src/assets/fonts', name + '.woff2')
    );
  }
  if (data.length < 48 || data.toString('ascii', 0, 4) !== 'wOF2')
    throw new Error(name + ' 的 WOFF2 文件头无效');
  const length = data.readUInt32BE(8);
  if (data.length !== length)
    throw new Error(
      `${name} 声明 ${length} 字节，实际 ${data.length} 字节。请检查字体是否被转换了换行。`
    );
}

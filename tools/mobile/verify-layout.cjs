// 仅使用本地编译产物、占位封面和自造时间数据。无账号和真实歌曲请求。
const { chromium } = require('playwright');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const site = path.resolve(process.argv[2] || 'dist');
const out = path.resolve(process.argv[3] || '.dev/mobile-screens');
const dims = [
  [320, 568],
  [390, 844],
  [568, 320],
  [844, 390],
  [600, 960],
  [800, 600],
  [768, 1024],
  [912, 1368],
  [1024, 768],
  [1280, 800],
  [1366, 1024],
  [1440, 900, true],
];
const base = 'http://127.0.0.1:33291';
fs.mkdirSync(out, { recursive: true });
const errors = [];
async function run() {
  assert.ok(
    fs.existsSync(path.join(site, 'index.html')),
    'Missing build directory'
  );
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--mute-audio', '--disable-background-networking'],
  });
  try {
    for (const [width, height, desktop = false] of dims) {
      const context = await browser.newContext({
        viewport: { width, height },
        screen: { width, height },
        hasTouch: !desktop,
        isMobile: !desktop,
        deviceScaleFactor: 1,
        locale: 'zh-CN',
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      if (!desktop)
        await page.addInitScript(dp => {
          window.androidBridge = {};
          window.Capacitor = {
            PluginHeaders: [{ name: 'DownloadStorage', methods: [] }],
          };
          document.addEventListener('DOMContentLoaded', () => {
            document.documentElement.dataset.smallestWidthDp = String(dp);
            dispatchEvent(new Event('ypm-native-viewport'));
          });
        }, Math.min(width, height));
      await page.route('**/*', r => {
        const url = new URL(r.request().url());
        if (url.pathname === '/art')
          return r.fulfill({
            path: path.resolve(__dirname, '../../images/logo.png'),
            headers: { 'access-control-allow-origin': '*' },
          });
        if (url.pathname.startsWith('/api/'))
          return r.fulfill({
            json: {
              code: 200,
              data: [{ id: 1 }, { id: 2 }],
              songs: [],
              privileges: [],
            },
          });
        if (url.origin !== base) return r.abort();
        const target = path.join(site, url.pathname);
        return r.fulfill({
          path:
            target.startsWith(site + '/') &&
            fs.existsSync(target) &&
            fs.statSync(target).isFile()
              ? target
              : path.join(site, 'index.html'),
        });
      });
      await page.goto(base + '/settings#/settings', {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForFunction(
        () => document.getElementById('app')?.__vue__,
        null,
        { timeout: 6000 }
      );
      await page.evaluate(
        async ({ base, desktop }) => {
          const app = document.querySelector('#app').__vue__,
            store = app.$store,
            p = store.state.player;
          const root = document.documentElement;
          if (!desktop) {
            root.style.setProperty('--safe-top', '26px');
            root.style.setProperty('--safe-bottom', '22px');
            if (innerWidth > innerHeight && innerHeight < 550) {
              root.style.setProperty('--safe-left', '36px');
              root.style.setProperty('--safe-right', '24px');
            }
          }
          Object.assign(store.state.settings, {
            lowResourceMode: false,
            lyricsBackground: true,
            amllEnableBlur: true,
            amllEnableSpring: true,
            amllEnableWordLevel: true,
            showLyricsTranslation: true,
            lyricFontSize: 28,
          });
          p._currentTrack = {
            id: 0,
            name: '海面上的星光',
            dt: 253000,
            al: { id: 27, name: '远方的灯塔', picUrl: base + '/art' },
            ar: [{ id: 41, name: '林间旅行者' }],
          };
          p._enabled = true;
          p._progress = 67;
          p.seek = () => 67.55;
          store.state.showLyrics = true;
          await app.$nextTick();
          const lyrics = app.$children.find(c => c.$options.name === 'Lyrics');
          if (!lyrics) throw Error('missing lyrics instance');
          const lines = Array.from({ length: 64 }, (_, i) => ({
            startTime: i * 4000,
            endTime: i * 4000 + 4000,
            translatedLyric: '第 ' + (i + 1) + ' 行 · 翻译示例',
            romanLyric: 'Transliteration ' + i,
            isBG: false,
            isDuet: false,
            words: Array.from('歌词排版测试' + (i + 1)).map((w, j) => ({
              word: w,
              startTime: i * 4000 + j * 480,
              endTime: i * 4000 + (j + 1) * 480,
            })),
          }));
          lyrics.setLyric(lines);
          window.fixture = { app, lyrics, p, store, lines };
          await document.fonts.ready;
        },
        { base, desktop }
      );
      await page.waitForTimeout(1100);

      const report = await page.evaluate(() => {
        function rect(el) {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height].map(Math.round);
        }
        const page = document.querySelector('.lyrics-page'),
          side = page.querySelector('.left-side');
        const root = document.documentElement;
        const buttons = [...side.querySelectorAll('.media-controls button')]
          .filter(x => x.offsetWidth)
          .map(b => [
            b.className,
            b.title,
            rect(b),
            rect(b.querySelector('svg:not([style*="display: none"])')),
          ]);
        return {
          state: { ...root.dataset },
          art: rect(side.querySelector('.cover-container')),
          text: rect(side.querySelector('.track-info')),
          buttons,
          scroll: side.scrollHeight - side.clientHeight,
          right: rect(page.querySelector('.right-side')),
        };
      });

      const name = width + 'x' + height;
      await page.screenshot({ path: path.join(out, name + '.png') });
      fs.writeFileSync(
        path.join(out, name + '.json'),
        JSON.stringify(report, null, 2)
      );
      if (desktop) {
        assert.equal(report.state.device, 'desktop');
        assert.equal(report.state.lyrics, 'split');
        await context.close();
        continue;
      }
      const tablet = Math.min(width, height) >= 600;
      const split = tablet && width > height;
      assert.equal(report.state.device, tablet ? 'tablet' : 'phone', name);
      assert.equal(report.state.lyrics, split ? 'split' : 'stacked', name);
      assert.ok(report.scroll <= 1, name + ' scroll ' + report.scroll);
      assert.equal(report.buttons.length, 6, name + ' button count');
      for (const [, title, [x, y, w, h]] of report.buttons) {
        assert.ok(
          x >= 0 && y >= 26 && x + w <= width + 1 && y + h <= height - 21,
          name + ' invisible ' + title
        );
        assert.ok(w >= 48 && h >= 48, name + ' target ' + title);
      }
      const play = report.buttons.find(b => b[1] === '播放');
      assert.ok(play[3][2] >= 38, name + ' play glyph');
      const [x, y, w, h] = report.art;
      assert.ok(
        x >= 0 &&
          x + w <= width + 1 &&
          y >= 26 &&
          y + h <= height - 22 &&
          w === h,
        name + ' cover'
      );
      if (width > height)
        assert.ok(
          split ? x + w < report.right[0] : x + w < report.text[0],
          name + ' collision'
        );
      else assert.ok(y + h < report.text[1], name + ' track overlaps cover');
      assert.ok(report.text[2] >= 115, name + ' title');
      console.log(
        name,
        report.state.device,
        report.state.lyrics,
        report.art.join(','),
        play[2][2],
        play[3][2]
      );
      if (width === 390 || width === 912) {
        const checkLayout = async mode =>
          page.waitForFunction(
            value => document.documentElement.dataset.lyrics === value,
            mode,
            { timeout: 3000 }
          );
        const rotate = async (w, h) => {
          await page.setViewportSize({ width: w, height: h });
          await page.waitForFunction(
            orientation =>
              document.documentElement.dataset.orientation === orientation,
            w > h ? 'landscape' : 'portrait',
            { timeout: 3000 }
          );
          await page.waitForTimeout(220);
        };
        await page.locator('.lyrics-page .left-side .cover-container').tap();
        await page.waitForFunction(
          () =>
            window.fixture.lyrics.mobilePane === 'lyric' &&
            !window.fixture.lyrics.heroRunning,
          null,
          { timeout: 4000 }
        );
        await page.waitForTimeout(380);
        const live = () =>
          page.evaluate(() => {
            const vm = window.fixture.lyrics.$refs.amllLyricPlayer;
            return (
              !!vm &&
              vm.fps === 60 &&
              !vm.disabled &&
              vm.player.currentLyricGroups.some(
                g => g.element.isConnected && g.mainLine.isEnabled
              )
            );
          });
        assert.ok(await live(), name + ' lyric pane not ready');
        await page.screenshot({ path: path.join(out, name + '-lyrics.png') });
        await rotate(height, width);
        await checkLayout(tablet ? 'split' : 'stacked');
        assert.ok(await live(), name + ' lost active line after rotation');
        await rotate(width, height);
        await checkLayout('stacked');
        assert.ok(
          await live(),
          name + ' lost active line returning to portrait'
        );
        await page.locator('.lyric-topbar-cover').tap();
        await page.waitForFunction(
          () =>
            window.fixture.lyrics.mobilePane === 'cover' &&
            !window.fixture.lyrics.heroRunning,
          null,
          { timeout: 4000 }
        );
        assert.ok(
          await page.evaluate(
            () => !window.fixture.lyrics.$refs.amllLyricPlayer?.frameId
          ),
          name + ' hidden frames'
        );
        await rotate(height, width);
        if (tablet) assert.ok(await live(), 'cover to split failed');
        await rotate(width, height);
        assert.equal(
          await page
            .locator('.lyrics-page .left-side .cover-container')
            .isVisible(),
          true
        );
        await page.locator('.media-queue-button').tap();
        await page.waitForFunction(
          () =>
            window.fixture.lyrics.$route.name === 'next' &&
            !window.fixture.store.state.showLyrics,
          null,
          { timeout: 3500 }
        );
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch(e => {
  console.error(e);
  process.exitCode = 1;
});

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
  [640, 960],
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
// 读取实际绘制汉字的字体。只读 font-family 无法识别字体文件解码失败和合成粗体。
async function renderedFonts(page, samples) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    for (const [, selector] of samples) {
      await page
        .locator(selector)
        .first()
        .waitFor({ state: 'visible', timeout: 4000 });
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
    });
    const { root } = await cdp.send('DOM.getDocument');
    const rows = [];
    for (const [label, selector, expectedWeight] of samples) {
      const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector,
      });
      assert.ok(nodeId, label + ' 缺少可见文本节点');
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', {
        nodeId,
      });
      const { text, weight } = await page
        .locator(selector)
        .first()
        .evaluate(el => ({
          text: el.textContent.trim(),
          weight: Number(getComputedStyle(el).fontWeight),
        }));
      rows.push({ label, text, weight, expectedWeight, fonts });
    }
    return rows;
  } finally {
    await cdp.detach();
  }
}

function checkFonts(rows) {
  for (const { label, text, weight, expectedWeight, fonts } of rows) {
    const expected =
      expectedWeight === 600 ? 'PingFangSC-Semibold' : 'PingFangSC-Regular';
    assert.equal(weight, expectedWeight, label + ' CSS 字重');
    const chinese = (text.match(/[一-鿿]/gu) || []).length;
    assert.ok(chinese > 0, label + ' 必须实际渲染本地汉字样本');
    const matches = fonts.filter(
      font =>
        font.isCustomFont &&
        (font.postScriptName
          ? font.postScriptName === expected
          : /PingFang\s*SC|苹方/.test(font.familyName))
    );
    assert.ok(
      matches.reduce((total, font) => total + font.glyphCount, 0) >= chinese,
      label + ' 应使用内置 ' + expected + '，实际为 ' + JSON.stringify(fonts)
    );
  }
}

async function checkPlaybackMode(page, pane) {
  const cover = pane === 'cover';
  const mode = page.locator(
    cover
      ? '.lyrics-page .media-controls .playback-mode'
      : '.lyrics-page .lyric-controls .playback-mode'
  );
  if (!cover)
    await page.evaluate(() => window.fixture.lyrics.showLyricControls());
  assert.equal(await mode.getAttribute('aria-haspopup'), null);
  assert.equal(await mode.getAttribute('title'), '顺序播放');
  for (const [label, next, icon, repeat, shuffle] of [
    ['循环播放', '单曲循环', 'repeat', 'on', false],
    ['单曲循环', '随机播放', 'repeat-1', 'one', false],
    ['随机播放', '顺序播放', 'shuffle', 'off', true],
    ['顺序播放', '循环播放', 'play-in-order', 'off', false],
  ]) {
    await mode.tap();
    const state = await mode.evaluate(button => {
      const { p, lyrics } = window.fixture;
      const use = button.querySelector('svg use');
      return {
        pane: lyrics.mobilePane,
        repeat: p.repeatMode,
        shuffle: p.shuffle,
        queue: p.list.slice(),
        current: p.current,
        title: button.title,
        hint: button.getAttribute('aria-label'),
        icon: use.getAttribute('xlink:href') || use.getAttribute('href'),
        active: button.classList.contains('active'),
      };
    });
    assert.equal(state.title, label);
    assert.ok(
      state.hint.includes(label) && state.hint.includes(next),
      state.hint
    );
    assert.equal(state.icon, '#icon-' + icon);
    assert.equal(state.active, shuffle || repeat !== 'off');
    assert.deepEqual(
      [state.pane, state.repeat, state.shuffle],
      [pane, repeat, shuffle]
    );
    assert.equal(state.queue[state.current], 0, '模式切换必须保留当前歌曲');
    assert.deepEqual(
      state.queue.slice().sort((a, b) => a - b),
      [0, 11, 22]
    );
    if (!shuffle) assert.deepEqual(state.queue, [11, 0, 22]);
    assert.equal(await page.locator('.lyrics-page .menu:visible').count(), 0);
    if (cover)
      assert.equal(await mode.locator('.mode-caption').innerText(), label);
  }
  if (!cover)
    await page.evaluate(() => window.fixture.lyrics.hideLyricControls());
}

async function checkPortrait(page, name, report, width) {
  const controls = page.locator(
    '.lyrics-page.tablet-portrait .left-side .controls'
  );
  const media = controls.locator('.media-controls.tablet-actions');
  const rects = await media.evaluate(row => {
    const buttons = [
      '.media-previous-button',
      '#play',
      '.media-next-button',
      '.tablet-lyrics',
      '.tablet-mode',
      '.media-queue-button',
    ];
    return buttons.map(selector => {
      const button = Array.from(row.querySelectorAll(selector)).find(
        el => el.getBoundingClientRect().width > 0
      );
      if (!button) throw Error('平板竖屏缺少可见按钮 ' + selector);
      const r = button.getBoundingClientRect();
      const icon = Array.from(button.querySelectorAll('svg'))
        .find(el => el.getBoundingClientRect().width > 0)
        ?.getBoundingClientRect();
      return {
        selector,
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        width: r.width,
        height: r.height,
        icon: icon && [icon.width, icon.height],
      };
    });
  });
  const play = Math.min(39, Math.max(29, width * 0.05));
  const skip = Math.min(54, Math.max(40, width * 0.07));
  for (let i = 0; i < 3; i++) {
    const button = rects[i];
    assert.ok(
      button.width >= 60 && button.height >= 60,
      name + ' ' + button.selector + ' tap area'
    );
    const expected =
      i === 1 ? [play, (play * 39) / 32] : [skip, (skip * 26) / 45];
    assert.ok(
      button.icon?.every((n, axis) => Math.abs(n - expected[axis]) < 0.6),
      name + ' ' + button.selector + ' glyph ' + button.icon
    );
    if (name === '640x960')
      assert.deepEqual(
        button.icon.map(Math.round),
        i === 1 ? [32, 39] : [45, 26]
      );
    const below = rects[i + 3];
    assert.ok(Math.abs(button.cx - below.cx) <= 1, name + ' column ' + i);
    assert.ok(
      button.cy + button.height / 2 <= below.cy - below.height / 2,
      name + ' row overlap'
    );
    for (const row of [0, 3]) {
      const current = rects[row + i];
      assert.ok(Math.abs(current.cy - rects[row].cy) <= 1, name + ' center y');
      if (i > 0) assert.ok(current.cx > rects[row + i - 1].cx, name + ' order');
    }
  }
  assert.equal(
    await controls.locator('.tablet-favorite').isVisible(),
    true,
    name + ' favorite'
  );
  const favorite = controls.locator('.tablet-favorite');
  const liked = (await favorite.getAttribute('aria-pressed')) === 'true';
  assert.equal(
    await favorite
      .locator('use')
      .evaluate(el => el.getAttribute('xlink:href') || el.getAttribute('href')),
    liked ? '#icon-heart-solid' : '#icon-heart',
    name + ' heart'
  );
  assert.equal(
    await controls.locator('.tablet-more').isVisible(),
    true,
    name + ' more'
  );
  if (name === '640x960') {
    const expected = [113, 95, 414, 414];
    report.art.forEach((value, i) =>
      assert.ok(
        Math.abs(value - expected[i]) <= 1,
        name + ' cover ' + report.art
      )
    );
    // 切换状态时只缩放封面，文字与进度条不跟随移动。
    const pause = await page.evaluate(async () => {
      const { p, app, lyrics } = window.fixture;
      const art = lyrics.$refs.coverArt;
      const title = lyrics.$el.querySelector('.track-info');
      const before = title.getBoundingClientRect().top;
      const settle = async () => {
        await app.$nextTick();
        await Promise.all(art.getAnimations().map(a => a.finished));
      };
      p._playing = true;
      await settle();
      const playing = art.getBoundingClientRect();
      const shift = title.getBoundingClientRect().top - before;
      const svg = document.querySelector('.tablet-actions #play svg');
      const rect = svg.getBoundingClientRect();
      const use = svg.querySelector('use');
      const href = use.getAttribute('xlink:href') || use.getAttribute('href');
      p._playing = false;
      await settle();
      return [
        href,
        Math.round(rect.width),
        Math.round(rect.height),
        Math.round(playing.width),
        Math.round(art.getBoundingClientRect().width),
        shift,
      ];
    });
    assert.deepEqual(pause, ['#icon-tablet-pause', 32, 39, 460, 414, 0]);
  }
}

async function checkSkipFeedback(page) {
  const state = await page.evaluate(async () => {
    const { lyrics, p } = window.fixture;
    const calls = [];
    const frames = [];
    const previous = p.playPrevTrack,
      next = p.playNextTrack;
    p.playPrevTrack = () => calls.push('previous');
    p.playNextTrack = () => calls.push('next');
    try {
      for (const name of ['previous', 'next', 'next']) {
        const button = lyrics.$el.querySelector('.media-' + name + '-button');
        button.click();
        const effects = button
          .querySelector('svg')
          .getAnimations()
          .filter(a => a.id === 'track-skip');
        frames.push([
          effects.length,
          effects[0]?.effect.getKeyframes()[1].transform,
        ]);
      }
    } finally {
      p.playPrevTrack = previous;
      p.playNextTrack = next;
    }
    return { calls, frames };
  });
  assert.deepEqual(state.calls, ['previous', 'next', 'next']);
  assert.deepEqual(
    state.frames.map(row => row[0]),
    [1, 1, 1]
  );
  assert.match(state.frames[0][1], /-20%/);
  assert.match(state.frames[1][1], /\(20%/);
}

async function checkProgressEnds(page, pane) {
  const selector =
    pane === 'cover'
      ? '.lyrics-page .progress-bar'
      : '.lyrics-page .lyric-progress';
  const bar = page.locator(selector);
  const rows = await bar.evaluate(async container => {
    const { p, app } = window.fixture;
    const initial = p._progress;
    const max = p.currentTrackDuration;
    const rail = container.querySelector('.slider .vue-slider-rail');
    const fill = rail.querySelector('.vue-slider-process');
    const handle = rail.querySelector('.vue-slider-dot-handle');
    const elapsed = container.querySelector('span');
    const result = [];
    try {
      // 播放器轮询得到小数秒；最后一次采样可能已经超过滑块的整数上限。
      for (const time of [
        0,
        0.05,
        0.49,
        0.99,
        1,
        1.25,
        2,
        max / 2,
        max - 0.3,
        max,
        max + 0.3,
        0,
      ]) {
        p._progress = time;
        await app.$nextTick();
        const bounds = rail.getBoundingClientRect();
        result.push({
          time,
          max,
          elapsed: elapsed.textContent.trim(),
          fill: fill.getBoundingClientRect().width,
          rail: bounds.width,
          height: bounds.height,
          clipped: getComputedStyle(rail).overflow === 'hidden',
          radius: parseFloat(getComputedStyle(fill).borderTopLeftRadius),
          handle: getComputedStyle(handle).visibility,
        });
      }
    } finally {
      p._progress = initial;
      await app.$nextTick();
    }
    return result;
  });
  for (const row of rows) {
    const label = pane + ' ' + row.time + 's';
    assert.ok(row.rail > 0 && row.height > 0, label + ' 进度条尺寸');
    assert.ok(row.clipped && row.radius >= row.height / 2, label + ' 圆角边界');
    assert.equal(row.handle, 'hidden', label + ' 非拖动状态隐藏手柄');
    if (row.time < 1) {
      assert.equal(row.elapsed, '0:00', label + ' 起播时间');
      assert.equal(row.fill, 0, label + ' 首秒内和归零后应为空轨');
    } else {
      const expected = row.rail * Math.min(row.time / row.max, 1);
      assert.ok(
        Math.abs(row.fill - expected) < 0.05,
        label + ' 填充宽度应为 ' + expected + 'px，实际为 ' + row.fill + 'px'
      );
    }
  }

  // 直接赋值无法覆盖 lazy 拖动。通过实际触摸事件检查手柄和松手后的填充。
  const initial = await page.evaluate(() => window.fixture.p._progress);
  const rail = bar.locator('.slider .vue-slider-rail');
  await rail.tap({ trial: true, timeout: 3000 });
  const bounds = await rail.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, fraction) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              {
                x: bounds.x + bounds.width * fraction,
                y: bounds.y + bounds.height / 2,
              },
            ],
    });
  const read = () =>
    rail.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      return {
        handle: getComputedStyle(el.querySelector('.vue-slider-dot-handle'))
          .visibility,
        fill: el.querySelector('.vue-slider-process').getBoundingClientRect()
          .width,
      };
    });
  try {
    await touch('touchStart', 0.25);
    await touch('touchMove', 0.75);
    const dragging = await read();
    assert.equal(dragging.handle, 'visible', pane + ' 拖动时显示手柄');
    assert.ok(
      Math.abs(dragging.fill - bounds.width * 0.75) < 2,
      pane + ' 填充跟随触摸位置'
    );
    await touch('touchMove', -0.01);
    assert.equal((await read()).fill, 0, pane + ' 拖回起点无残留填充');
    await touch('touchEnd');
    await rail
      .locator('.vue-slider-dot-handle')
      .waitFor({ state: 'hidden', timeout: 2000 });
    assert.equal((await read()).fill, 0, pane + ' 松手后保持空轨');
  } finally {
    await cdp.detach();
    // 本地布局样例没有音频实例，拖动后显式同步滑块值，供后续面板测试复用。
    await page.evaluate(async initial => {
      const { p, app } = window.fixture;
      p._progress = 0;
      await app.$nextTick();
      p._progress = initial;
      await app.$nextTick();
    }, initial);
  }
}

// 在切换前记录起点，持续到交接后的第一帧。图层常驻时必须检查实际显示状态。
async function captureHero(page, selector, pane) {
  await page.evaluate(targetPane => {
    const root = document.querySelector('.lyrics-page');
    const art = root.querySelector('.cover-container');
    const shadow = art.querySelector('.shadow');
    const thumb = root.querySelector('.lyric-topbar-cover');
    const source = targetPane === 'lyric' ? art : thumb;
    const target = targetPane === 'lyric' ? thumb : art;
    const measure = el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const base = parseFloat(style.width);
      // 单独验证 transform 后的视觉半径。CSS 半径与 scale 分别插值时，中途会过冲。
      const radius = Math.min(
        width / 2,
        (parseFloat(style.borderTopLeftRadius) * width) / base
      );
      return {
        x,
        y,
        width,
        height,
        radius,
        base,
        visible:
          width > 0 &&
          height > 0 &&
          style.visibility === 'visible' &&
          Number(style.opacity) > 0,
      };
    };
    const record = { pane: targetPane, source: measure(source), frames: [] };
    window.fixture.heroProbe = record;
    const sample = time => {
      const hero = root.querySelector('.lyrics-hero');
      if (root.classList.contains('hero-running')) {
        const img = hero?.querySelector('img');
        record.frames.push({
          time,
          box: hero && measure(hero),
          imageWidth: img?.offsetWidth,
          imageReady: Boolean(img?.complete && img.naturalWidth),
          coverHidden: getComputedStyle(art).visibility === 'hidden',
          shadowHidden: getComputedStyle(shadow).visibility === 'hidden',
          thumbHidden: getComputedStyle(thumb).visibility === 'hidden',
        });
      } else if (root.dataset.pane === targetPane) {
        record.target = measure(target);
        record.heroHidden = !!hero && getComputedStyle(hero).display === 'none';
        return;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, pane);
  await page.locator(selector).tap();
  await page.waitForFunction(() => !!window.fixture.heroProbe.target, null, {
    timeout: 4000,
  });
  return page.evaluate(() => window.fixture.heroProbe);
}

function checkHero({ pane, source, target, frames, heroHidden }) {
  const label = '640x960 Hero → ' + pane;
  const fullSize = Math.max(source.width, target.width);
  assert.ok(
    source.visible && target.visible,
    label + ' 交接前后真实封面应可见'
  );
  assert.ok(frames.length > 3, label + ' 缺少过渡帧');
  assert.ok(
    frames.every(frame => frame.box?.visible),
    label + ' 飞行图层出现空帧'
  );
  const middle = frames.filter(({ box }) => {
    const progress = (box.width - source.width) / (target.width - source.width);
    return progress > 0.05 && progress < 0.95;
  });
  assert.ok(middle.length >= 2, label + ' 未采到足够的中间帧');
  const minRadius = Math.min(source.radius, target.radius);
  const maxRadius = Math.max(source.radius, target.radius);
  for (const { box, imageWidth } of middle) {
    assert.ok(
      Math.abs(box.base - fullSize) <= 1 &&
        Math.abs(imageWidth - fullSize) <= 1,
      label +
        ' 应使用大封面尺寸绘制，实际图层与图片宽度 ' +
        box.base +
        ' / ' +
        imageWidth
    );
  }
  for (const { box } of frames) {
    assert.ok(
      box.radius >= minRadius - 1 && box.radius <= maxRadius + 1,
      label + ' 视觉圆角异常 ' + box.radius.toFixed(2) + 'px'
    );
  }
  assert.ok(
    frames.every(f => f.coverHidden && f.shadowHidden && f.thumbHidden),
    label + ' 原位置的封面或投影仍然可见'
  );
  assert.ok(
    frames.every(f => f.imageReady),
    label + ' 飞行中图片尚未就绪'
  );
  assert.ok(heroHidden, label + ' 交接完成后应隐藏常驻图层');
  const last = frames[frames.length - 1].box;
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(
      Math.abs(last[key] - target[key]) <= 3,
      label + ' 落位时 ' + key + ' 跳变'
    );
  }
}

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
        // 队列会查询歌曲详情，播放器初始化还会请求私人 FM。
        // 内置服务使用独立端口，离线响应需要允许当前测试页面携带凭据。
        if (
          (url.origin === 'http://127.0.0.1:3000' &&
            ['/song/detail', '/personal_fm'].includes(url.pathname)) ||
          (url.origin === base && url.pathname.startsWith('/api/'))
        )
          return r.fulfill({
            headers: {
              'access-control-allow-origin': base,
              'access-control-allow-credentials': 'true',
            },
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
      const insets =
        width === 640 && height === 960
          ? { top: 40, bottom: 0 }
          : { top: 26, bottom: 22 };
      await page.evaluate(
        async ({ base, desktop, insets }) => {
          const app = document.querySelector('#app').__vue__,
            store = app.$store,
            p = store.state.player;
          const root = document.documentElement;
          if (!desktop) {
            root.style.setProperty('--safe-top', insets.top + 'px');
            root.style.setProperty('--safe-bottom', insets.bottom + 'px');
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
          p.list = [11, 0, 22];
          p.current = 1;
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
        { base, desktop, insets }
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
            b.title || b.getAttribute('aria-label'),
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
          x >= 0 &&
            y >= insets.top &&
            x + w <= width + 1 &&
            y + h <= height - insets.bottom + 1,
          name + ' invisible ' + title
        );
        assert.ok(w >= 48 && h >= 48, name + ' target ' + title);
      }
      const play = report.buttons.find(b => b[1] === '播放');
      if (tablet && !split) await checkPortrait(page, name, report, width);
      else assert.ok(play[3][2] >= 38, name + ' play glyph');
      if ([390, 844, 640, 1024].includes(width))
        await checkPlaybackMode(page, 'cover');
      if ([390, 640, 1024].includes(width)) await checkSkipFeedback(page);
      if ([390, 844, 640, 1024].includes(width))
        await checkProgressEnds(page, 'cover');
      const [x, y, w, h] = report.art;
      assert.ok(
        x >= 0 &&
          x + w <= width + 1 &&
          y >= insets.top &&
          y + h <= height - insets.bottom &&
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
      if (width === 390 || width === 912 || width === 640) {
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
        const coverFonts =
          width === 640
            ? await renderedFonts(page, [
                [
                  '封面歌名',
                  '.lyrics-page .left-side .track-info .title > :first-child',
                  600,
                ],
                [
                  '封面歌手',
                  '.lyrics-page .left-side .track-info .subtitle > :first-child',
                  400,
                ],
              ])
            : null;
        const shrink =
          width === 640
            ? await captureHero(
                page,
                '.lyrics-page .tablet-actions .tablet-lyrics',
                'lyric'
              )
            : null;
        if (!shrink)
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
        if (coverFonts) {
          const lyricFonts = await renderedFonts(page, [
            [
              '逐字歌词',
              '.amll-lyric-player [class*="lyricMainLine"][class*="active"] span:not(:has(span)):not(:empty)',
              600,
            ],
            [
              '歌词译文',
              '.amll-lyric-player [class*="lyricLine"][class*="active"] > [class*="lyricSubLine"]:not(:empty)',
              600,
            ],
            ['歌词顶部歌名', '.lyrics-page .lyric-topbar-title', 600],
          ]);
          const rows = [...coverFonts, ...lyricFonts];
          fs.writeFileSync(
            path.join(out, name + '-fonts.json'),
            JSON.stringify(rows, null, 2)
          );
          checkFonts(rows);
        }
        await page.screenshot({ path: path.join(out, name + '-lyrics.png') });
        await page.evaluate(() => window.fixture.lyrics.showLyricControls());
        await checkProgressEnds(page, 'lyric');
        await checkPlaybackMode(page, 'lyric');
        await rotate(height, width);
        await checkLayout(tablet ? 'split' : 'stacked');
        assert.ok(await live(), name + ' lost active line after rotation');
        await rotate(width, height);
        await checkLayout('stacked');
        assert.ok(
          await live(),
          name + ' lost active line returning to portrait'
        );
        if (shrink) {
          const grow = await captureHero(page, '.lyric-topbar-cover', 'cover');
          fs.writeFileSync(
            path.join(out, name + '-hero.json'),
            JSON.stringify({ shrink, grow }, null, 2)
          );
          checkHero(shrink);
          checkHero(grow);
        } else await page.locator('.lyric-topbar-cover').tap();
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

// node --test tools/amll/verify-credit-timeline.mjs
// 只使用合成文字和时间戳，无需播放器、账号或外部接口。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseNeteaseLyric,
  filterNeteaseLyric,
  collapseWordLevelLines,
  getLyricLineContent,
} from '../../src/utils/amllLyrics.js';

// 读取与播放器一致的安装产物。内部时间线与焦点控制器没有公开导出，
// 只加载数据处理与排版模块，避免构造依赖浏览器 DOM 的播放器。
const source = readFileSync(
  new URL(import.meta.resolve('@applemusic-like-lyrics/core')),
  'utf8'
);
const start = source.indexOf('//#region src/utils/time.ts');
const end = source.indexOf('//#region src/utils/derivative.ts');
assert.ok(start >= 0 && end > start, '请核对 AMLL core 的模块边界');
const {
  LyricDataManager,
  TimelineController,
  FocusController,
  LyricPlayerBase,
} = Function(
  source.slice(start, end) +
    ';return {LyricDataManager,TimelineController,FocusController,LyricPlayerBase};'
)();

const credit = (t, tx) => JSON.stringify({ t, c: [{ tx }] });
function phrase(startTime, endTime, label) {
  const duration = endTime - startTime;
  const half = duration / 2;
  return (
    `[${startTime},${duration}](${startTime},${half},0)句` +
    `(${startTime + half},${half},0)${label}`
  );
}
function parse(rows) {
  return filterNeteaseLyric(
    parseNeteaseLyric({ yrc: { lyric: rows.join('\n') } }),
    '测试歌手'
  );
}

function createTimeline(lines) {
  const data = new LyricDataManager();
  data.setOriginalLines(lines);
  const groups = data.getProcessedLines().filter(line => !line.isBG);
  const timeline = new TimelineController();
  const focus = new FocusController();
  timeline.setTimeBounds(groups);
  return (time, seek = false) => {
    timeline.sync(time, seek);
    const snapshot = timeline.getSnapshot();
    const target = focus.resolve(snapshot, groups.length, {
      isAutoAlignSuspended: false,
      hasBottomContent: false,
      canDisplayInterlude: true,
    });
    const visualFrame = {
      latestIndex: snapshot.latestHighlightedIndex ?? snapshot.scrollToIndex,
    };
    const active = groups.filter((_, i) =>
      LyricPlayerBase.prototype.resolveIsActive.call(
        { visualFrame },
        i,
        snapshot
      )
    );
    const labels = indices =>
      [...indices]
        .sort((a, b) => a - b)
        .map(i => getLyricLineContent(groups[i]));
    return {
      playing: labels(snapshot.playingGroups),
      highlighted: labels(snapshot.highlightedGroups),
      active: active.map(getLyricLineContent),
      focus:
        target.type === 'line'
          ? getLyricLineContent(groups[target.index])
          : target.type,
    };
  };
}

function onlyLine(snapshot, label) {
  assert.deepEqual(snapshot, {
    playing: [label],
    highlighted: [label],
    active: [label],
    focus: label,
  });
}

const intro = [
  credit(0, '作词：A'),
  credit(1000, '作曲：B'),
  credit(2000, '制作人：C'),
];
const body = [phrase(33520, 36040, '甲'), phrase(36250, 40210, '乙')];
const outro = [credit(262390, '录音：D'), credit(262794, '混音：E')];

for (const wordLevel of [true, false]) {
  test(
    (wordLevel ? '逐字' : '逐行') +
      '模式下片头制作人不占用前奏和正文，跳转后焦点一致',
    () => {
      const raw = parse([...intro, ...body, ...outro]);
      const at = createTimeline(wordLevel ? raw : collapseWordLevelLines(raw));
      onlyLine(at(0, true), '作词：A');
      onlyLine(at(1000), '作曲：B');
      onlyLine(at(2000), '制作人：C');
      const gap = at(15000);
      assert.equal(gap.focus, 'interlude');
      assert.deepEqual(gap.highlighted, []);
      onlyLine(at(33520), '句甲');
      onlyLine(at(35685), '句甲');
      onlyLine(at(36250), '句乙');
      onlyLine(at(35685, true), '句甲');
      onlyLine(at(37000, true), '句乙');
      onlyLine(at(262390, true), '录音：D');
      onlyLine(at(262794), '混音：E');
    }
  );
}

test('富文本区间只取同段有效间隔，同时限制行尾和词尾', () => {
  const raw = parse([...intro, ...body, ...outro]);
  assert.deepEqual(
    raw.slice(0, 5).map(l => [l.startTime, l.endTime]),
    [
      [0, 1000],
      [1000, 2000],
      [2000, 3000],
      [33520, 36040],
      [36250, 40210],
    ]
  );
  for (const line of raw.filter(l => l.words.length === 1)) {
    assert.equal(line.words[0].startTime, line.startTime);
    assert.equal(line.words[0].endTime, line.endTime);
    assert.ok(line.endTime - line.startTime <= 1000);
  }
  assert.equal(raw.find(l => l.startTime === 262390).endTime, 262794);
});

test('片头片尾署名集中放在正文前时也不跨越整首歌', () => {
  const at = createTimeline(parse([...intro, ...outro, ...body]));
  onlyLine(at(35685, true), '句甲');
  onlyLine(at(37000), '句乙');
});

test('前奏很短或署名与正文同时开始时，制作人不会与正文一起高亮', () => {
  for (const first of [0, 500]) {
    const at = createTimeline(
      parse([
        credit(0, '制作人：C'),
        phrase(first, first + 3000, '甲'),
        phrase(4000, 6000, '乙'),
      ])
    );
    onlyLine(at(first, true), '句甲');
    onlyLine(at(first + 1600), '句甲');
    onlyLine(at(first + 1600, true), '句甲');
  }
});

test('同一时刻的署名保留全部文字，后续独立署名重新采用一秒时长', () => {
  const rows = parse([
    credit(0, '角色A'),
    credit(0, '角色B'),
    credit(400, '角色C'),
    ...body,
    credit(262390, '角色D'),
  ]);
  assert.equal(getLyricLineContent(rows[0]), '角色A / 角色B');
  assert.deepEqual(
    rows.map(l => [l.startTime, l.endTime]),
    [
      [0, 400],
      [400, 800],
      [33520, 36040],
      [36250, 40210],
      [262390, 263390],
    ]
  );
});

test('首词时间早于行头时，制作人区间在首词开始前结束', () => {
  const rows = parse([
    credit(0, '制作人：C'),
    '[1000,2000](500,1500,0)句(2000,1000,0)甲',
    phrase(4000, 6000, '乙'),
  ]);
  assert.equal(rows[0].endTime, 500);
  assert.equal(rows[0].words[0].endTime, 500);
  onlyLine(createTimeline(rows)(700, true), '句甲');
});

test('正常重叠的两句合唱保留同时高亮和原有焦点', () => {
  const at = createTimeline(
    parse([
      phrase(1000, 5000, '甲'),
      phrase(3000, 6000, '乙'),
      phrase(6400, 8100, '丙'),
    ])
  );
  const duet = {
    playing: ['句甲', '句乙'],
    highlighted: ['句甲', '句乙'],
    active: ['句甲', '句乙'],
    focus: '句甲',
  };
  onlyLine(at(1200, true), '句甲');
  assert.deepEqual(at(3600), duet);
  assert.deepEqual(at(3600, true), duet);
  onlyLine(at(6600), '句丙');
});

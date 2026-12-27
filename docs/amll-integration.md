# AMLL 歌词整合

本文记录 YesPlayMusic 这次歌词整合的范围、数据链路、组件接口、翻译合并规则、性能数据、构建方式与已知限制。文中引用的文件以仓库当前分支的工作树为准。

## 目标与范围

这次整合把歌词页的歌词渲染换成 Apple Music-like Lyrics（以下称 AMLL），并调整歌词数据的取得与解析链路。范围包含四部分：

- 播放器：歌词行的渲染、逐字擦除、弹簧动画、间奏圆点、行间过渡、歌词行的点击与右键事件
- 背景：歌词页的流动渐变背景，由专辑封面生成
- 歌词数据链路：`/lyric/new` 接口的请求、制作人员富文本行的规范化、逐字歌词与普通歌词的解析、翻译与音译的合并
- 设置项：逐字歌词开关、歌词字号、歌词行的垂直锚点位置、弹簧动画、非当前行的模糊与缩放、已播放行的隐藏、歌词背景类型、背景帧率、背景渲染比例

范围之外的内容：播放内核、音频解码、播放控制、歌单与搜索。AMLL core 的源码放在 `applemusic-like-lyrics` 子模块里，用途是查阅源码与本地构建 core，运行时不引用它；运行时依赖 npm 上的 `@applemusic-like-lyrics/core@0.6.0` 与 `@applemusic-like-lyrics/lyric@1.1.0`，以及七个 `@pixi/*` 包（AMLL core 把它们声明为 peer），`postcss-nesting` 在 devDependencies。

## 数据链路

```mermaid
flowchart TD
  A["player.currentTrack 变化<br/>src/views/lyrics.vue"] --> B["getLyric(trackID)<br/>src/api/track.js 请求 /lyric/new"]
  A --> A2["getCloudLyric<br/>云盘内嵌歌词，直接返回纯文本"]
  B --> C["payload：lrc / yrc / tlyric / ytlrc / romalrc / yromalrc"]
  A2 --> C2["云盘歌词：lrc.lyric 纯文本"]
  C --> D["normalizeNeteaseLyricText<br/>src/utils/amllLyrics.js：富文本制作人员行还原为同格式普通行"]
  C2 --> D
  D --> E{"文本含词级行"}
  E -- 是 --> F["parseYrc<br/>@applemusic-like-lyrics/lyric"]
  E -- 否 --> G["parseLrc<br/>@applemusic-like-lyrics/lyric"]
  F --> H["parseNeteaseLyric：有逐字歌词时以 yrc 为准，否则退回 lrc；丢弃空内容行与 endTime 不大于 startTime 的行"]
  G --> H
  H --> I["mergeAuxiliaryLines<br/>ytlrc 优先、tlyric 兜底写入 translatedLyric；yromalrc 优先、romalrc 兜底写入 romanLyric"]
  I --> J["filterNeteaseLyric<br/>处理作词、作曲为「无」的行与纯音乐提示"]
  J --> K["lyricToShow<br/>src/views/lyrics.vue 按页面选择只保留翻译或音译"]
  K --> L["AmllLyricPlayer<br/>setLyricLines，逐帧 setCurrentTime 与 update"]
  K -.-> M["AmllBackgroundRender 的 hasLyric"]
```

链路细节：

- 曲目切换时 `src/views/lyrics.vue` 的 `currentTrack` watcher 调用 `getLyric()`，先清空上一首的歌词，再用请求序号丢弃过期响应，避免慢请求覆盖新曲目的歌词。
- 普通歌曲走 `src/api/track.js` 的 `getLyric`，请求 `/lyric/new`；不再使用 `/lyric`。路由注册在 `src/ncmModDef.js`，`/lyric/new` 必须排在 `/lyric` 之前，Express 的 `app.use` 按注册顺序做前缀匹配，排在后面会被 `/lyric` 先接走，逐字歌词就拿不到。
- `/lyric/new` 后端对应 `/api/song/lyric/v1`，带逐字歌词的响应含 `lrc/klyric/tlyric/romalrc/yrc/ytlrc`，不带逐字歌词时只有 `lrc/klyric/tlyric/romalrc`，`lrc` 字段始终存在。
- 云盘歌曲的内嵌歌词走 `getCloudLyric`，接口返回的是纯文本，构造为 `{ lrc: { lyric } }` 交给同一套解析函数。
- `normalizeNeteaseLyricText` 把 `/lyric/new` 里的裸 JSON 富文本行（形如 `{"t":开始毫秒,"c":[{"tx":"文本","li":"链接"},...]}`）还原成与所在文本同格式的普通行。制作人员行集中在歌曲开头与结尾，时长只由紧随其后的下一条富文本行决定，之后没有富文本行时沿用上一条已算出的时长；让时长延伸到下一句歌词的开始会把整段前奏并进这一行，前奏的间奏区间随之消失。
- `parseLyricText` 按行首格式选择解析器：文本里出现 `[开始时间,时长](开始时间,时长,保留)` 这种词级时间戳时交给 `parseYrc`，其余 LRC 家族的格式交给 `parseLrc`。网易云音乐历史上把毫秒分隔符写成冒号（`[00:20:97]` 表示 20.970 秒），解析前的正则同时接受 `[mm:ss]`、`[mm:ss.xx]`、`[mm:ss.xxx]` 与 `[mm:ss:xx]` 四种写法。
- `src/views/lyrics.vue` 的 `lyricToShow` 按页面上选择的类型生成新的歌词行对象，只保留翻译或音译其中一种；关闭逐字歌词时先调用 `collapseWordLevelLines`，把每一行的 `words` 折叠成覆盖整行的单个音节；AMLL 要求歌词行传入后不得再修改。

## 组件职责

### src/components/AmllLyricPlayer.vue

AMLL 歌词播放组件在 Vue 2 下的封装。AMLL 的歌词组件本身与框架无关，只暴露一个宿主元素和一组命令式接口，官方的 Vue 绑定只支持 Vue 3，因此这里直接封装核心组件。

输入：

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `lines` | Array | AMLL 歌词行数组，时间单位为毫秒，必填 |
| `timeSource` | Function | 返回当前播放进度（毫秒）的函数，必填 |
| `playing` | Boolean | 是否正在播放，默认 `false` |
| `disabled` | Boolean | 是否停用，停用后不再逐帧更新动画，默认 `false` |
| `alignAnchor` | String | 目标歌词行的垂直锚点方式，默认 `center` |
| `alignPosition` | Number | 目标歌词行在组件高度上的位置比例，默认 `0.5` |
| `enableSpring` | Boolean | 是否启用弹簧动画，默认 `true` |
| `enableBlur` | Boolean | 是否模糊非当前歌词行，默认 `true` |
| `enableScale` | Boolean | 是否缩放非当前歌词行，默认 `true` |
| `hidePassedLines` | Boolean | 是否隐藏已经播放过的歌词行，默认 `false` |
| `wordFadeWidth` | Number | 逐字动画的渐变宽度，以歌词字号为倍数，默认 `0.5` |
| `fontSize` | Number | 歌词字号（像素），为 `0` 时使用 AMLL 默认字号 |

输出：

- 事件 `line-click`、`line-dblclick`（由同一次点击的 `event.detail` 区分）携带 `{ lineIndex, line }`
- 事件 `line-contextmenu` 携带 `{ lineIndex, line, nativeEvent }`，宿主通过 `preventDefault` 关闭浏览器默认菜单
- 宿主元素内部由 AMLL 播放器实例自行管理 DOM

用到的 AMLL 接口：`LyricPlayer` 构造、`getElement`、`setLyricLines`、`setCurrentTime`、`update(delta)`、`resume` / `pause`、`rebuildLyricView`、`onResize`、`setAlignAnchor`、`setAlignPosition`、`setEnableSpring`、`setEnableBlur`、`setEnableScale`、`setHidePassedLines`、`setWordFadeWidth`、`interludeDots.clearInterlude`、`calcLayout`，以及 `line-click`、`line-contextmenu` 两个事件。

播放进度不走响应式数据：AMLL 需要逐帧拿到高精度的进度，让父组件每帧更新数据会带动整个视图重新渲染，因此由本组件持有一个 `requestAnimationFrame` 循环，每帧调用 `timeSource` 取得进度。播放器实例、帧编号、逐帧标量都放在 `created` 里的实例字段上，不放进 `data`；Vue 2 会把 `data` 里的对象整棵遍历并建立 Observer，类实例会被判定为可观察对象，逐帧写入会多走一层响应式 setter。

### src/components/AmllBackgroundRender.vue

AMLL 动态背景组件，用专辑封面渲染流动渐变。

输入：

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `album` | String | 专辑封面链接 |
| `playing` | Boolean | 是否正在播放 |
| `visible` | Boolean | 歌词页及窗口均可见时为真 |
| `hasLyric` | Boolean | 当前歌曲是否有歌词，渲染器据此调整动态效果 |
| `fps` | Number | 背景动画帧率，默认 `30` |
| `renderScale` | Number | 渲染比例，默认 `0.5` |

输出：宿主元素下由渲染器插入的画布。用到的 AMLL 接口：`BackgroundRender.new(MeshGradientRenderer)`、`getElement`、`setAlbum`、`setFPS`、`setRenderScale`、`setHasLyric`、`resume`、`pause`、`dispose`。

背景使用两个可复用的画布。可见时将新封面加载到备用画布，两张画布用 600 ms 交叉渐变切换，完成后暂停旧画布。切歌过快时只保留最新封面。隐藏期间暂停两张画布及过渡，取消备用封面的加载，恢复时重置帧时钟并继续过渡。播放暂停但页面可见时仍能展示新封面。

### src/utils/amllLyrics.js

| 导出 | 输入 | 输出 |
| --- | --- | --- |
| `normalizeNeteaseLyricText(text)` | 接口返回的歌词文本 | 规范化后的纯 LRC 或纯 YRC 文本 |
| `parseNeteaseLyric(payload)` | `/lyric/new` 的返回值，或 `{ lrc: { lyric } }` | AMLL 歌词行数组 `LyricLine[]` |
| `getLyricLineContent(line)` | 一条歌词行 | 该行的纯文本内容 |
| `filterNeteaseLyric(lines, artistName)` | 歌词行与歌手名称 | 过滤后的歌词行 |
| `collapseWordLevelLines(lines)` | 歌词行数组 | 每行只含覆盖整行的单个音节的歌词行数组 |

`parseNeteaseLyric` 的处理顺序：优先解析 `yrc`，没有可用行时退回 `lrc`；丢弃内容为空与 `endTime <= startTime` 的行，逐字歌词会把开头的制作人员名单压缩成零时长的行，这类行没有可以显示的时间；把翻译与音译合并进主歌词行。`filterNeteaseLyric` 沿用 YesPlayMusic 原有的制作人员名单规则：去掉内容为「无」的作词、作曲行；当歌词很短且带有「纯音乐，请欣赏」提示时，再去掉与歌手同名的作词、作曲行，此时如果只剩下纯音乐提示，则视为没有歌词。

## 逐字歌词开关

设置键 `amllEnableWordLevel`，默认 `true`，设置页文案「逐字歌词」，位置在「显示歌词背景」与「歌词使用弹簧动画」之间。开启时歌词行按 `yrc` 的解析结果逐词渲染，擦除、词级上浮与强调往复都按每个音节的起止时间推进。

关闭时，`lyricToShow` 用 `collapseWordLevelLines` 把每行折叠成一个覆盖整行的音节。AMLL 将这批行识别为非动态歌词，直接使用整行文本，省去分词、逐字遮罩和时间变量写入。

开关只改变歌词行的投影，不重新请求歌词：`lyricToShow` 是依赖 `settings` 的计算属性，开关变化后重新计算，`AmllLyricPlayer` 的 `lines` watcher 随即调用 `setLyricLines`。`this.lyric` 保存的原始歌词行不变：云盘歌曲的歌词载入结果写进它，Touch Bar 上报直接读取它；右键复制取播放器回传的歌词行，用 `getLyricLineContent` 拼接 `words` 得到文本。折叠只改变 `words` 的拆分方式，拼出的文本与时间不变，这些路径都不受影响。

## 翻译字段与合并规则

`/lyric/new` 的逐字翻译字段是 `ytlrc`，普通翻译字段是 `tlyric`；逐字音译是 `yromalrc`，普通音译是 `romalrc`。此前的代码读的是 `ytlyric`，该键在接口响应里不存在，1694 首语料中 0 首带这个字段，于是逐字歌词曲目上 71.5% 的翻译行被丢弃。当前实现按 `payload?.ytlrc?.lyric || payload?.tlyric?.lyric` 取翻译，音译同理按 `yromalrc` 优先、`romalrc` 兜底。

翻译、音译与主歌词来自接口的不同字段，两边的开始时间只在部分行上完全相等。`mergeAuxiliaryLines` 按时间顺序为每条主歌词行挑选窗口内时间最接近的辅助行，规则如下：

- 容差窗口取该主歌词行时长的一半与 500ms 中较小的值。500ms 的依据是语料里辅助行与主歌词行开始时间不等时，时间差的中位数为 244ms、p75 为 470ms、p90 为 810ms，取 500ms 作为上限既能配上绝大多数同一句歌词，又不会够到相邻的一句；同时不得超过行长的一半，否则一句短歌词会越过自己的结束时间去取下一句的翻译。
- 主歌词行与辅助行各自按开始时间升序处理，辅助行用一个单调推进的游标扫描，落在「主歌词开始时间减去 500ms」之前的辅助行不会再被任何更晚的主歌词行用到，可以直接跳过。
- 一条辅助行只能写入一条主歌词行，写入后从候选里移除；同一时间可能出现多行歌词（例如开头的制作人员名单），距离相同时保留先出现的那条。
- 写入主歌词行的字段是 `translatedLyric` 与 `romanLyric`，AMLL 播放器据此显示翻译与音译。

1694 首语料上的复核结果：

| 指标 | 改动前 | 改动后 |
| --- | --- | --- |
| 未写入翻译的主歌词行 | 31027 | 8 |
| 完全没有翻译的曲目 | 587 | 0 |
| 主歌词行总数 | 不变 | 不变 |

具体到曲目 `Complicated`，94 行歌词里改动前写入 0 行翻译，改动后写入 92 行。

## 逐字歌词的渲染与测量

### 每行独立的播放时钟

Electron 13 使用 Chromium 91 的 `CalcMaskAnimator`。词元素继续使用原有的 CSS 渐变和 `clamp` 表达式。主行和伴唱行各自把 `--amll-player-time` 写在该行文字容器上，翻译、音译与其他歌词行无需继承这次修改。支持标准遮罩的浏览器继续使用 Web Animations。

实际渐变会提前进入词的内边距，并在词结束后继续移动。设词速为 `v = 文字宽度 / max(1, 词时长的绝对值)`，每端需要额外覆盖 `(内边距 + 渐变宽度 / 2) / v` 毫秒。按各词的最早和最晚变化时刻确定整行的有效区间，再向外取整留出浮点误差。区间内每帧同步真实媒体时间，区间外保留相应边界值。跳过整行、反向跳转和离屏后重新挂载都按当前播放位置求值。

### 排版、滚动和暂停

- 歌词组排序后复用 `lyricGroupIndexMap`。视口检查从每帧 O(n²) 降到 O(n)，保留原有的渲染范围、模糊和弹簧参数。已到达目标且没有延迟动作的弹簧可以休眠。
- 只有挂载的歌词行参与测量。忽略无效尺寸，词宽、行宽、字号与渐变输入相同时复用遮罩。预加载范围内使用实际行高，避免 Chromium 的离屏占位高度反复触发尺寸通知。
- 进入渲染范围时保留三帧的位置保护，滚动和归位期间按屏幕刷新率更新。交互开始时处理已挂载的元素，后续仅跟踪新挂载和等待归还过渡样式的元素。
- 常规播放以 60 FPS 为目标，节能模式保留 30 FPS。暂停后等待运动及延迟动作结束再停止帧循环。媒体跳转、滚动、尺寸和设置变化都会唤醒。切换垂直锚点直接更新现有播放器。
- 歌词请求在解析前检查曲目与请求序号。隐藏时保留有效数据，重新可见后再渲染。macOS 上的 Touch Bar 在播放有歌词的歌曲时每 100 ms 检查行号，正常播放沿用游标，跳转时使用二分查找。

### 2026-12-27 离线实测

macOS arm64，Apple M5，Electron 13.6.9，Chromium 91.0.4472.164。窗口 1440 × 840，设备像素比 2。测试使用独立的无声窗口，关闭遮挡降频，使用真实的 Howler 播放时钟和本地静音 WAV。测试歌词为 120 行，每行 10 个字、2.5 秒，字号 28，翻译、模糊、缩放、弹簧全部开启。动态背景为 MeshGradientRenderer，30 FPS，渲染比例 0.5。所有版本均提示 WebGL 不支持 `EXT_color_buffer_float`。

A 为 `4e28bb1` 与当时本机实际安装的原始 core。B 在同一份源码上补回当时已有的主行缩放和间奏圆点补丁。C 是提交 `981753b` 的渲染代码。按 A、C、B、C、A 的顺序分别运行，播放窗口约 8 秒，暂停 3.6 秒后再采样 1.1 秒。所有数字来自渲染进程，主线程任务时间包括脚本、样式与绘制相关任务，不能用于推算整机功耗或 GPU 占用。

| 版本 | 遮罩更新次数/秒 | 样式重算 ms | 脚本 ms | 主线程任务 ms | 歌词更新间隔超过 25 ms 次数 | 暂停后更新次数/秒 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A 第一次 | 29.6 | 762.1 | 240.1 | 2519.0 | 5 | 14.5 |
| C 第一次 | 60.0 | 137.7 | 100.2 | 916.3 | 0 | 0 |
| B | 29.9 | 678.1 | 225.6 | 2384.9 | 4 | 15.4 |
| C 第二次 | 60.1 | 135.2 | 97.5 | 910.8 | 0 | 0 |
| A 第二次 | 29.5 | 729.1 | 251.9 | 2554.8 | 10 | 15.4 |

两轮平均，C 相对 A 的样式重算减少 81.7%，主线程任务时间减少 64.0%。C 的两次采样均未触发 `ResizeObserver loop limit exceeded`。统计遮罩更新时，每次 `player.update` 内的一次或多次时间变量写入合计一帧。没有逐字内容或没有词需要更新的时段允许零次写入。

在 101.375 秒暂停，固定歌词背板，B 与 C 的 28 和 52 号字体歌词区域截图均为 1168 × 1648，逐像素差异均为零。另用 Chromium 对照相同时间下局部时钟与完整时钟的遮罩计算值，包含大字号、对唱、和声、跳转和重新打开页面，72,850 次比较均一致。动态背景另行检查两层画布、过渡时间、暂停、恢复及快速切歌。

## 构建与环境

项目要求 Node 22.12 以上，`.nvmrc` 与 devenv 都用 Node 22：`@applemusic-like-lyrics/core` 把测试工具 `vitest` 4 列为运行时依赖，它要求 Node 20 以上；`resolutions` 里把 `@vue/cli-shared-utils` 钉住的 `@achrinza/node-ipc` 9.2.2 提到 9.2.10，9.2.2 的 `engines` 只声明到 Node 17。webpack 4 的压缩环节在 Node 17 以上需要 `NODE_OPTIONS=--openssl-legacy-provider`。electron-builder 默认从 GitHub 下载对应版本的 Electron，网络不通时可以先把压缩包放进任意本地目录，再用 `ELECTRON_CACHE` 指过去：

```sh
yarn install
NODE_OPTIONS=--openssl-legacy-provider npx vue-cli-service electron:build -p never -m
```

产物为 `dist_electron/YesPlayMusic-mac-<版本>-arm64.dmg`。macOS 上应用未签名，首次打开需要在 Finder 里右键选择「打开」。

`applemusic-like-lyrics` 是 git 子模块，指向 `https://github.com/amll-dev/applemusic-like-lyrics.git`，锁定提交 `86200dea`，比 npm 上的 `core-bundle@0.6.0` 多一个性能提交 `#619`。安装依赖和读取 Vue CLI 配置时，`tools/amll/ensure-core-patch.cjs` 逐段检查补丁，自动补齐缺失的修改。遇到无法识别的上下文会在写入前报错。更换核心版本时需要同时更新版本号、锁文件和补丁。

## 已知限制与上游对比

### 弹簧开关的作用范围（上游接口范围）

`setEnableSpring` 只控制歌词行的位移与缩放弹簧。逐字歌词的词级上浮（`float-word`）与强调往复（`sin` 曲线）没有开关，实测关闭弹簧后动画数量不变（151 个）。要让这两类动画也受设置控制，需要 AMLL core 暴露对应的接口。

### Chromium 91 的能力限制

- CSS 嵌套：AMLL 的 `style.css` 使用嵌套语法，构建时用 `postcss-nesting` 展开（`vue.config.js` 的 postcss 配置，指定插件会覆盖 vue-cli 默认配置，因此一并带上 `autoprefixer`）。
- `mix-blend-mode: plus-lighter` 与无前缀 `mask-image` 不支持：歌词层因此改用普通混合并跟随主题文字颜色（`AmllLyricPlayer.vue` 的样式覆盖），逐字擦除走计算遮罩回退。
- Media Queries Level 4 的区间语法不支持：AMLL 的 `style.css` 里有三处 `@media screen and (width <= 768px)` / `(width <= 500px)`，在 Chromium 91 上全部失效。这是上游产物的问题，记录为已知限制。

## 如何复现测量

测量与验证脚本放在 `tools/amll`：

| 脚本 | 用途 |
| --- | --- |
| `verify-translation-merge.mjs` | 用 `.dev/amll` 的语料复核翻译与音译的合并结果 |
| `verify-controlled-player-time.mjs` | 校验播放帧率、暂停休眠、交互唤醒和过渡保护 |
| `verify-core.cjs` | 检查两种模块格式、弹簧延迟与遮罩边界 |
| `benchmark-offline.cjs` | 离线测量编译后的界面，支持 `--verify` 和 `--capture` |
| `verify-runtime-effects.js` | 校验逐字擦除仍在推进、暂停期间滚动仍会重绘 |
| `perf-metrics.js`、`perf-summarize.js` | 采集帧时间、长任务、DOM 样式写入与主线程计数，并压缩成一行便于对比 |
| `perf-ab.js` | 在真实播放中按补丁项做 A/B 测量，判断哪一项样式工作占据主线程 |
| `electron-probe-perf.js` | 启动带远程调试端口的 Electron 探测实例 |
| `cdp-eval.js` | 通过 CDP 在页面里执行表达式并打印结果 |
| `serve-netease-api.js`、`serve-embedded-api.js` | 启动本地接口服务，临时目录指向 `.dev/amll/netease-tmp` |
| `probe-animations.js`、`probe-lyric-dom.js`、`probe-mask-computed.js`、`probe-mask-nan.js`、`probe-mask-progress.js`、`probe-mask-usage.js` | 采集动画数量、歌词 DOM 与遮罩相关状态 |

语料与中间产物放在本机的 `.dev/amll` 目录，`.gitignore` 已排除，不随仓库分发。要复现下面的测量与验证，需要先在本地准备这些文件（语料可用本地接口服务逐个曲目请求 `/lyric/new` 生成，Electron 压缩包可在联网时由 electron-builder 自动下载后留存）：

| 路径 | 内容 |
| --- | --- |
| `.dev/amll/census-lyrics.json` | 1694 首 `/lyric/new` 的原始响应 |
| `.dev/amll/census-rows.json` | 逐首的字段长度、解析行数、过滤结果等汇总 |
| `.dev/amll/census-verify.json`、`.dev/amll/census-current-logic.json` | 复核结果 |
| `.dev/amll/reports` | 此前的分析报告 |
| `.dev/amll/electron-cache` | 离线打包用的 Electron 13.6.9 压缩包（darwin-arm64 与 darwin-x64 两份）与解压缓存 |
| `.dev/amll/netease-tmp` | 接口服务的临时目录 |

逐帧性能数据由打包版 Electron 13 配合远程调试采集，采样窗口 8 秒，用 `electron-probe-perf.js` 打开页面后由 `perf-metrics.js` 采集，再用 `perf-summarize.js` 汇总。

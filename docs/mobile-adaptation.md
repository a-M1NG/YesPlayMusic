# 移动端适配与 Capacitor 打包

本文记录移动端布局体系、歌词页交互、Android 构建与 Playwright 测试方式。

## 布局体系

设备类别决定适用的交互方式，窗口可用空间决定导航与歌词布局。

### 内在布局

间距、字号、封面尺寸、圆角全部写成 `clamp()`、`min()`、`max()` 或 `rem`，随视口宽度与根字号连续变化。横向排列的容器用 `flex-wrap` 加 `flex: 1 1 <最小内容宽度>`，空间不足时自动换行。封面网格用 `auto-fill` 加 `minmax()`，列数由容器宽度决定。

### 容器测量

`src/utils/layout.js` 的 `observeSize` 封装 `ResizeObserver`，按帧合并回调。两类组件据此计算：

- `CoverRow`：`countColumns(容器宽度, 8.25rem * 根字号, columnNumber, 列间距)`，结果写入根元素的 `--cover-cols`，`columnNumber` 只作为上限。
- `TrackList`：`min(columnNumber, visibleTrackColumns(容器宽度, 根字号))`，结果写入根元素的 `data-columns`，`TrackListItem` 据此隐藏次要列。

### 设备与窗口

`src/utils/viewportPolicy.js` 是首屏脚本和运行时共用的判定函数。Vue CLI 将它写入页面，`src/utils/layout.js` 负责后续尺寸、指针类型和安全区变化。`src/mixins/viewport.js` 把结果提供给 Vue 组件。

Android 的 `MainActivity` 在页面加载和配置变化时同步 `smallestScreenWidthDp`。从 600 dp 起按平板处理。浏览器使用屏幕短边与触摸能力，也识别采用桌面标识的 iPad。接入鼠标后仍采用原生上报的设备尺寸。页面根元素保存 `data-device`、`data-orientation`、`data-layout` 和 `data-lyrics`。

| 使用场景 | 导航 | 歌词页 |
| --- | --- | --- |
| 手机竖屏 | 紧凑 | 大封面在上、播放控制在下，点击切换歌词 |
| 手机横屏 | 紧凑 | 封面在左、控制在右，歌词仍为独立面板 |
| 平板竖屏 | 紧凑 | 大封面和独立歌词面板 |
| 平板横屏 | 空间充足时使用顶部导航 | 左侧封面与控制，右侧歌词。窄分屏回到独立面板 |
| 桌面 | 按可用空间决定 | 保留原有分栏与小窗口切换 |

尺寸阈值集中在 `src/utils/viewportLimits.js`。16 px 根字号下，常规导航需要 832 × 480，桌面分栏需要 864 × 480，平板横屏分栏需要 720 × 448。计算时扣除系统栏和挖孔区域，阈值随根字号缩放。旋转时取消过期的封面过渡，保留当前面板和播放位置。

### CSS 变量

变量定义在 `src/assets/css/responsive.scss`，通过 `vue.config.js` 的 `css.loaderOptions.sass.additionalData` 全局注入：

| 变量 | 取值 |
| --- | --- |
| `--gutter` | `clamp(0.75rem, 4vw, 10vw)` |
| `--section-space` | `clamp(1.75rem, 1rem + 3vw, 3.5rem)` |
| `--font-display` | `clamp(1.5rem, 1rem + 2.6vw, 3.5rem)` |
| `--font-section` | `clamp(1.125rem, 0.9rem + 1vw, 1.75rem)` |
| `--font-body` | `clamp(0.9375rem, 0.9rem + 0.2vw, 1.0625rem)` |
| `--cover-size` | `clamp(7rem, 38vw, 18rem)` |
| `--cover-min` | `8.25rem` |
| `--nav-height` | `clamp(3rem, 2.6rem + 0.8vw, 4rem)` |
| `--player-height` | `clamp(3rem, 2.6rem + 0.8vw, 4rem)` |
| `--tabbar-height` | `clamp(3rem, 2.8rem + 0.6vw, 3.5rem)` |
| `--control-size` | `clamp(2rem, 1.75rem + 1vw, 2.5rem)` |
| `--radius-md` | `clamp(0.5rem, 0.4rem + 0.4vw, 0.75rem)` |
| `--safe-top/right/bottom/left` | `env(safe-area-inset-*)` |
| `--app-height` | 由 `syncAppHeight()` 写入的视口高度 |

`--app-height` 替代 `100vh` 与 `100dvh`：Electron 13 是 Chromium 91，不支持 `dvh`；移动端地址栏收缩时 `innerHeight` 与 `visualViewport.height` 会变化。

### 视觉断点

- `@media (pointer: coarse)`：触摸目标最小 2.75rem，隐藏自定义滚动条。
- `@media (prefers-reduced-motion: reduce)`：关闭动画与过渡。

播放器按面板布局、设备类别和可用高度分配空间。

## 歌词页

### 状态

| `showLyrics` | `data-pane` | 表现 |
| --- | --- | --- |
| `false` | 不适用 | 歌词页关闭 |
| `true` | `cover` | 只显示封面面板 |
| `true` | `lyric` | 只显示 AMLL 歌词面板 |

`data-lyrics='split'` 时两个面板同时显示（左右分栏），`stacked` 时互斥显示。判断来自 `layout.js` 的同一份测量结果，旋转屏幕或改变窗口尺寸后即时生效。

### 交互

- 点击封面面板的封面区域：切到歌词面板，封面以 Hero 动画飞到顶部缩略图。
- 点击（tap）：位移小于 10px 且时长小于 300ms 才算点击；点击歌词行间空白时，控制栏隐藏则先显示控制栏，控制栏已显示则切回封面面板。
- 拖动：位移超过 10px 交给 AMLL 的滚动查看，不切换面板。
- 点击具体的歌词行：跳转到该行时间点；暂停状态下跳转后直接开始播放。
- 左上角返回按钮：关闭歌词页，回到进入歌词页之前的页面，与 Android 返回键一致；点击顶部缩略图或曲目信息仍返回封面面板。
- 关闭歌词页时保留当前面板，下次打开回到上次退出时的面板。
- 封面区域支持下滑关闭，纵向位移超过 80px 且纵向占优时关闭。
- 触摸设备拖动查看歌词期间关闭模糊；松手后仍停留在手动滚动位置时保持关闭，自动归位回当前播放行后恢复非当前行模糊。AMLL 自带的 `:hover` 规则在触摸拖动后会粘住并清掉模糊，组件把每行的内联 `filter` 同步到 CSS 变量并覆盖该规则。

### Hero 动画

两段式布局下，点击大封面进入歌词，点击顶部缩略图或标题返回大封面。两个方向都使用固定定位的动画图层。

- 动画图层提前加载同一张封面，等待解码期间保持隐藏。图片尚未就绪或系统开启减少动态效果时，直接切换面板。
- 切到歌词面板时，等 AMLL 当前行定位重排结束后再写目标 `transform`，避免重排卡顿让过渡时钟跳过前段。
- 入场定位时保持弹簧关闭并抑制行位移过渡 20 帧，第一帧就是稳定排版；700ms 后再恢复用户的弹簧设置，消除行距收敛动画。
- 两侧面板交叉淡化时，用 `visibility` 隐藏原封面容器、投影与缩略图。平板上的阴影随动画图层一起移动，返回大图后再用 320 ms 淡入彩色投影。
- 飞行段两个面板用绝对定位重叠，`top` 与 `height` 显式按 `--safe-top` 扣除状态栏，否则顶栏会顶进状态栏；`left-side` 的基础 `transition: all` 在飞行期间与落位后 600ms 内关闭，避免绝对定位切回普通流时高度被动画成一次上移再落回。
- Web Animations 使用 420 ms 和 `cubic-bezier(0.32, 0.72, 0, 1)`。两个方向均按大封面尺寸绘制。按比例计算各关键帧的圆角，避免缩放时中间帧的圆角过大。
- 动画完成时隐藏移动图层并显示目标。旧浏览器通过 CSS 过渡与 `transitionend` 完成交接。旋转屏幕、切换封面或关闭页面会取消当前动画。

### 封面与歌词交互

- 主播放行提供上一首、播放或暂停、下一首。切歌按钮在点击后向切歌方向移动再回弹，播放操作立即执行。启用减少动态效果后，封面与切歌按钮会直接切换状态。
- 手机与平板的辅助行依次提供歌词、播放模式和队列。分栏时歌词按钮回到当前行。点按模式按钮，依次切换顺序播放、列表循环、单曲循环和随机播放。封面页短暂显示新模式名称，歌词页控制栏同步更新图标。私人 FM 禁用模式切换和队列入口。
- 平板竖屏将爱心和更多菜单放在歌名右侧。640 × 960 的窗口在顶部安全区为 40 px 时，封面播放时为 460 × 460 px，暂停后居中缩小到 414 × 414 px。歌名和进度条保持原位，主播放按钮触摸区域约为 88 × 84 px。
- 手机和平板的封面页与歌词页在播放时间不足 1 秒时显示 `0:00`，进度条保持空白。播放达到 1 秒后，填充宽度按实际播放时间占进度条总时长的比例计算。到达或超过滑块上限时保持满格。轨道两端按圆角裁切，拖动时显示手柄，松手后隐藏。
- 平板竖屏按封面各色块面积选择渐变背景的主色，限制亮度以保证白色文字清晰。旋转屏幕复用同一次取色结果。
- 390 × 844 手机竖屏的播放图标约 47 px，触控区域约 70 px，切歌图标约 34 px。1024 × 768 平板横屏的播放图标 56 px，触控区域 84 px。辅助按钮至少 48 × 48 px。矮屏优先留出操作区和系统安全区。
- 移动端采用 AMLL 的局部遮罩时钟和弹簧休眠机制，常规模式目标 60 FPS，节能模式 30 FPS。触摸拖动时暂停模糊，自动归位后恢复。隐藏面板停止动画帧，切换回来保留原有入场保护和 420 ms 封面动画。
- 歌词页纵向排列时，字号为设置值的 1.25 倍，范围为 1.75 至 4.5 rem。分栏使用设置值，触摸设备的歌词位置比例为 0.42。触摸设备沿用封面取色渐变背景。

## Android 下载

长按歌曲或打开歌单、专辑、封面页的更多菜单，可以将歌曲加入下载队列。导航栏显示下载进度，下载页可搜索、筛选、暂停、继续、重试、播放文件和打开所在目录。设置页可选择目录、音质、并发、速度、标签、封面与歌词格式。

- 使用 `/song/download/url/v1` 获取允许下载的完整音频。匿名请求不携带账号信息，必要时按登录权限选择音质。仅有试听地址时跳过任务。
- 队列使用 IndexedDB。内置 Node 服务复用桌面端下载引擎和标签处理线程。服务仅监听本机回环地址，下载接口校验来源及应用会话。临时目录位于应用私有的 `filesDir/downloads`。中断后依据文件标识和 Range 响应判断能否续传。
- Android 10 及以上默认通过 MediaStore 写入 `Music/YesPlayMusic`。如果系统拒绝在音乐目录保存独立歌词，尝试使用 `Download/YesPlayMusic` 下的对应子目录。Android 6 到 9 首次下载会打开系统目录选择器。手动选定目录后使用系统提供的持久授权。
- 下载完成后保存系统的 `content://` 地址。修复标签时保留原文件，并将修复版以新名称导出。清除记录保留已保存的歌曲。

## Android 构建

工具链全部在仓库内 `.tooling/`：

- Node v22.12.0、Yarn 1.22.22、Temurin JDK 17.0.13+11
- Android cmdline-tools 11076708、platform-tools、platforms;android-34、build-tools;34.0.0
- Gradle 8.2.1，缓存目录 `.tooling/gradle-home`
- Playwright 1.49.1 与 Chromium，缓存目录 `.tooling/ms-playwright`

首次准备：

```sh
bash scripts/bootstrap.sh
bash scripts/install-deps.sh
```

按下文的「依赖与兼容补丁」准备内置接口依赖后执行构建。`scripts/mobile-build.sh` 会检查接口模块，调用 `scripts/build-mobile-downloads.cjs` 生成服务和工作线程，再将页面同步给 Capacitor。默认启用 `VUE_APP_EMBEDDED_API=1`。

```sh
bash scripts/mobile-build.sh
bash scripts/verify-apk.sh
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`。

命令需要 `bash` 执行：`env.sh` 用 `BASH_SOURCE` 定位仓库根，zsh 下直接 `source` 会拿不到路径。

### Android 配置

- `capacitor.config.ts`：`appId=com.yesplaymusic.mobile`、`webDir=dist`、`androidScheme=https`、`allowMixedContent=true`、`server.cleartext=true`。
- `android/variables.gradle`：`minSdkVersion=23`、`compileSdkVersion=34`、`targetSdkVersion=34`。
- `android/app/src/main/AndroidManifest.xml`：`usesCleartextTraffic="true"` 与 `INTERNET` 权限。
- `android/local.properties`：指向 `.tooling/android-sdk` 的绝对路径，已被 gitignore，换机器需要重新生成。

### 接口地址

浏览器开发时 `/api` 由 devServer 代理到 `localhost:3000`。原生壳没有代理，纯 UI 版需要在设置页填写“接口服务器地址”，写入 `settings.apiBaseUrl`；内置接口服务版固定使用 `http://127.0.0.1:3000`，首次启动不会弹引导页。`src/utils/request.js` 在请求拦截器里每次读取该值，原生平台优先使用它，未填写时回落到 `VUE_APP_NETEASE_API_URL`。修改后立即生效，无需重启应用。

接口服务需要返回 CORS 头，允许 `https://localhost` 携带 Cookie 访问。`scripts/api-server.js` 用 3000 端口代理 3001 端口的接口进程并补齐响应头。

代理层另有两项环境适配：

- `FALLBACK_DNS_SERVERS`：系统 DNS 不可达时，用公共 DNS 接管 `dns.lookup`，默认 `223.5.5.5,119.29.29.29`。
- `API_CACHE_TTL_MS`：GET 响应缓存时长，默认 10 分钟。缓存键去掉 `timestamp` 与 `realIP`，因此页面里的 noCache 时间戳不会每次都打上游。启动时会预热首页与示例歌单的常用接口。

## 离线验证

从仓库根目录运行，无需登录。浏览器测试使用本地的生产构建和测试数据，生成的截图与控件位置记录保存在 `.dev/mobile-screens`。已有 Chromium 可通过 `CHROMIUM_PATH` 指定。

```sh
mkdir -p .dev/temp
export TMPDIR="$PWD/.dev/temp"
node tools/amll/ensure-core-patch.cjs
node scripts/build-mobile-downloads.cjs
node --test tools/mobile/verify-devices.cjs tools/downloads/verify*.cjs tools/amll/verify-core.cjs
node tools/amll/verify-controlled-player-time.mjs
node tools/optimization/verify-lyrics-lifecycle.cjs
VUE_APP_EMBEDDED_API=1 NODE_OPTIONS=--openssl-legacy-provider node_modules/.bin/vue-cli-service build --no-clean --dest .dev/mobile-ui
node tools/mobile/verify-layout.cjs .dev/mobile-ui
```

`verify-layout.cjs` 检查 12 组移动端尺寸和 1 组桌面尺寸，覆盖横竖屏切换、歌词焦点、封面过渡、队列入口和控件边界。进度条检查包含起播不足 1 秒、播放时间带小数、播放到末尾超出滑块上限和触摸拖回起点四种情况。`verify-mobile-platform.cjs` 使用内存模拟系统目录选择、媒体库和数据库，实际执行队列、Node 回环传输和音频处理。设备上的授权弹窗和文件管理器还需用对应 Android 系统验证。

## Playwright 测试

```sh
bash -c 'source scripts/env.sh && yarn test:e2e'
```

联网用例覆盖页面交互、旋转、根字号、结构切换、详情页与桌面截图。可用 `yarn test:e2e --list` 查看完整列表。

Chromium 在系统 DNS 故障时解析不了音乐 CDN 与音频域名，而播放器只在音频真正开始播放后启用，因此 `e2e/playwright.config.ts` 给浏览器加了 `--host-resolver-rules`，把 `*.music.126.net`、`*.music.163.com` 与 `music.163.com` 指到固定地址。系统 DNS 正常的环境可以去掉这个参数。

配置在 `e2e/playwright.config.ts`，`webServer` 会启动 `scripts/dev-api.sh`（3000）与开发服务器（20201），已存在的服务直接复用。

覆盖内容：

- 尺寸扫描矩阵：宽度 320 到 1440 共 14 档，高度 320 到 1180 共 7 档，检查无横向溢出、导航与底部栏可见、CoverRow 列数与 `countColumns` 一致、TrackList 的 `data-columns` 与宽度对应、滚动到底后内容不被播放器遮挡。
- 根字号缩放：18px 与 20px 下阈值按比例移动，列数相应减少。
- 旋转：390×844 与 844×390 往返切换，检查布局属性与列数同步更新。
- 结构切换：宽度从 1440 连续收紧到 320，检查 `data-layout` 与 `data-lyrics` 在预期位置变化。
- 歌词页：真实流程（首页 → 歌单 → 播放 → 歌词页），封面与歌词面板切换、返回关闭、分栏与两段式切换。
- 歌词页新增交互：返回按钮关闭整页并保留路由、暂停后点非当前行歌词跳转并开始播放、播放按钮三列居中、底部控制栏 20% 高度与循环/随机并入播放行两侧、Hero 正反向逐帧连续性。
- 歌词页行为：关闭后记住上次面板、封面三段宽度与行间距、入场歌词行位置稳定、触摸拖动期间不模糊且自动归位后恢复非当前行模糊。
- 桌面截图回归：1440×900 与基线比对，`maxDiffPixelRatio` 为 0.02。

这些联网测试直接请求接口。登录态页面（`/library`、`/daily/songs`、`/library/liked-songs`）需要真实账号，当前环境未覆盖。

## 已知限制

- 当前仓库仅提供 Android 原生工程。
- 此前的 OPD2515（Android 17，arm64）验证涵盖旧版内置服务、播放、MediaSession 通知与全面屏适配，新版下载与布局尚未在该机验证。`/dev/kvm` 对当前用户不可用，模拟器只能软件渲染。
- 后台播放依赖前台服务，通知栏与锁屏控制走 MediaSession，没有引入 Media3。
- 播放依赖上游音乐接口，上游偶尔返回 502 时歌词页与播放器用例需要重跑。

## 内置接口服务

APK 默认在应用进程内运行网易云接口服务和下载服务。

实现方式：

- `android/app/src/main/jniLibs/arm64-v8a/libnode.so` 是 nodejs-mobile 18.20.4 的 Node 运行时。
- `libnodejsbridge.so` 由 `android/app/src/main/cpp/native-lib.cpp` 编译，调用 `node::Start` 并把 stdout/stderr 转到 logcat。
- `NodeRunner.java` 在 `MainActivity.onCreate` 里启动后台线程，把 `assets/nodejs` 复制到 `filesDir/nodejs` 后执行 `main.js`。
- `assets/nodejs/main.js` 启动 `@neteaseapireborn/api`（3001）并加一层 CORS 代理（3000），WebView 访问 `http://127.0.0.1:3000`。

构建产物：

- `app-debug.apk`（arm64，约 102MB）包含完整依赖，安装后服务随应用启动与退出。
- 去掉 `jniLibs`、`assets/nodejs` 与 `MainActivity` 里的 `NodeRunner.start` 调用后得到纯 UI 版（约 6.6MB），接口地址需要在设置页填写。

限制：x86_64 的 libnode 依赖 AVX，而当前软件模拟器（QEMU TCG）不提供 AVX，加载 `main.js` 时会在 Buffer 路径崩溃。ARM64 真机不经过该代码路径。模拟器只用于验证 UI 层。

### 依赖与兼容补丁

`assets/nodejs/node_modules` 不进版本管理：根 `.gitignore` 的 `node_modules` 规则会排除它，但 APK 构建时会被整体打包。克隆仓库后 `assembleDebug` 能通过，运行时 `require('@neteaseapireborn/api')` 找不到，内置服务起不来，首页空白。需要重新生成：

```sh
cd android/app/src/main/assets/nodejs
npm install --omit=dev @neteaseapireborn/api@4.29.13 express@4.21.2
```

依赖树里两处为 nodejs-mobile 18.20.4 改过，重新安装后需要再打：

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `node_modules/router/node_modules/path-to-regexp/dist/index.js` | 第 11、12 行的 `ID_START`、`ID_CONTINUE` 改成 `^[$_a-zA-Z]$` 与 `^[$\u200c\u200d0-9a-zA-Z]$` | Node 18 没有 Unicode 属性转义，`\p{ID_Start}` 加载即 `SyntaxError` |
| `node_modules/@neteasecloudmusicapienhanced/api/util/crypto.js` | 第 213 行 `new TextDecoder('utf-8')` 去掉 `{ fatal: true }` | 无完整 ICU 的构建对该选项抛 `ERR_NO_ICU`，`isUtf8` 恒返回 `true` |


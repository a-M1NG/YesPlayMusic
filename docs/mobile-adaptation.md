# 移动端适配与 Capacitor 打包

本文记录移动端布局体系、歌词页交互、Android 构建与 Playwright 测试方式。

## 布局体系

布局由可用空间驱动，不按设备型号划分尺寸档位。三层结构：

### 内在布局

间距、字号、封面尺寸、圆角全部写成 `clamp()`、`min()`、`max()` 或 `rem`，随视口宽度与根字号连续变化。横向排列的容器用 `flex-wrap` 加 `flex: 1 1 <最小内容宽度>`，空间不足时自动换行。封面网格用 `auto-fill` 加 `minmax()`，列数由容器宽度决定。

### 容器测量

`src/utils/layout.js` 的 `observeSize` 封装 `ResizeObserver`，按帧合并回调。两类组件据此计算：

- `CoverRow`：`countColumns(容器宽度, 8.25rem * 根字号, columnNumber, 列间距)`，结果写入根元素的 `--cover-cols`，`columnNumber` 只作为上限。
- `TrackList`：`min(columnNumber, visibleTrackColumns(容器宽度, 根字号))`，结果写入根元素的 `data-columns`，`TrackListItem` 据此隐藏次要列。

### 语义切换

只有两个切换点，集中在 `src/utils/layout.js` 的 `LAYOUT_THRESHOLDS`，数值由控件实测总宽推导：

| 常量 | 取值（16px 根字号） | 推导依据 |
| --- | --- | --- |
| `compactBelow` | 832px | 播放器完整控件（封面、曲名、三组按钮、音量条、歌词按钮）总宽约 790px 加两侧留白 |
| `splitMinWidth` | 864px | 左侧封面与控制在 480px 高时所需宽度，加右侧歌词最小可读宽度 |
| `splitMinHeight` | 480px | 封面与播放控制纵向排布的最小高度 |

`computeLayout` 返回 `{ mode: 'compact' | 'regular', lyrics: 'stacked' | 'split' }`：

```
compact = 宽度 < compactBelow * (根字号 / 16) 或 高度 < splitMinHeight * (根字号 / 16)
split   = 宽度 >= splitMinWidth * (根字号 / 16) 且 高度 >= splitMinHeight * (根字号 / 16)
```

结果写入 `document.documentElement.dataset.layout` 与 `dataset.lyrics`，样式只读取这两个属性。首屏初值由 `public/index.html` 的内联脚本在样式加载前写入，避免闪烁。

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

项目内不再有按宽度切换的媒体查询。

## 歌词页

### 状态

| `showLyrics` | `data-pane` | 表现 |
| --- | --- | --- |
| `false` | 不适用 | 歌词页关闭 |
| `true` | `cover` | 只显示封面面板 |
| `true` | `lyric` | 只显示 AMLL 歌词面板 |

`data-lyrics='split'` 时两个面板同时显示（左右分栏），`stacked` 时互斥显示。判断来自 `layout.js` 的同一份测量结果，旋转屏幕或改变窗口尺寸后即时生效。

### 交互

- 点击封面面板的封面区域：切到歌词面板。
- 点击（tap）：位移小于 10px 且时长小于 300ms 才算点击；点击歌词行间空白切回封面面板。
- 拖动：位移超过 10px 交给 AMLL 的滚动查看，不切换面板。
- 点击具体的歌词行：保持原有的跳转播放位置行为。
- 返回按钮：关闭歌词页。
- 封面区域支持下滑关闭，纵向位移超过 80px 且纵向占优时关闭。

### 渲染参数

- 面板切换使用 `v-show`，保留 `AmllLyricPlayer` 实例。AMLL 在 `display:none` 时会把歌词行高度写成 0 并取消观察，销毁重建会丢失布局。
- 移动端字号 `clamp(1.375rem, 6vw, 2.125rem)`，`fps` 取 30，`alignPosition` 取 0.42，触摸设备默认关闭非当前行的模糊。
- 动态背景在触摸设备默认使用渐变，AMLL 背景渲染比例取 0.35。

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

构建：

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

浏览器开发时 `/api` 由 devServer 代理到 `localhost:3000`。原生壳没有代理，需要在设置页填写“接口服务器地址”，写入 `settings.apiBaseUrl`。`src/utils/request.js` 在请求拦截器里每次读取该值，原生平台优先使用它，未填写时回落到 `VUE_APP_NETEASE_API_URL`。修改后立即生效，无需重启应用。

接口服务需要返回 CORS 头，允许 `https://localhost` 携带 Cookie 访问。`scripts/api-server.js` 用 3000 端口代理 3001 端口的接口进程并补齐响应头。

代理层另有两项环境适配：

- `FALLBACK_DNS_SERVERS`：系统 DNS 不可达时，用公共 DNS 接管 `dns.lookup`，默认 `223.5.5.5,119.29.29.29`。
- `API_CACHE_TTL_MS`：GET 响应缓存时长，默认 10 分钟。缓存键去掉 `timestamp` 与 `realIP`，因此页面里的 noCache 时间戳不会每次都打上游。启动时会预热首页与示例歌单的常用接口。

## Playwright 测试

```sh
bash -c 'source scripts/env.sh && yarn test:e2e'
```

当前结果：28 个用例全部通过（14 个宽度扫描、6 个歌词页用例、旋转、根字号、结构切换、详情页与桌面截图回归）。

Chromium 在系统 DNS 故障时解析不了音乐 CDN 与音频域名，而播放器只在音频真正开始播放后启用，因此 `e2e/playwright.config.ts` 给浏览器加了 `--host-resolver-rules`，把 `*.music.126.net`、`*.music.163.com` 与 `music.163.com` 指到固定地址。系统 DNS 正常的环境可以去掉这个参数。

配置在 `e2e/playwright.config.ts`，`webServer` 会启动 `scripts/dev-api.sh`（3000）与开发服务器（20201），已存在的服务直接复用。

覆盖内容：

- 尺寸扫描矩阵：宽度 320 到 1440 共 14 档，高度 320 到 1180 共 7 档，检查无横向溢出、导航与底部栏可见、CoverRow 列数与 `countColumns` 一致、TrackList 的 `data-columns` 与宽度对应、滚动到底后内容不被播放器遮挡。
- 根字号缩放：18px 与 20px 下阈值按比例移动，列数相应减少。
- 旋转：390×844 与 844×390 往返切换，检查布局属性与列数同步更新。
- 结构切换：宽度从 1440 连续收紧到 320，检查 `data-layout` 与 `data-lyrics` 在预期位置变化。
- 歌词页：真实流程（首页 → 歌单 → 播放 → 歌词页），封面与歌词面板切换、返回关闭、分栏与两段式切换。
- 桌面截图回归：1440×900 与基线比对，`maxDiffPixelRatio` 为 0.02。

测试不使用网络拦截与假数据。登录态页面（`/library`、`/daily/songs`、`/library/liked-songs`）需要真实账号，当前环境未覆盖。

## 已知限制

- 只提供 Android 工程。当前机器没有 macOS 与 Xcode，没有构建 iOS，Capacitor 工程结构兼容后续添加 iOS。
- 未在真机或模拟器上运行 APK：`/dev/kvm` 对当前用户不可用，模拟器只能软件渲染。APK 通过 `aapt2`、`apksigner` 与包内资源清单校验。
- 不做后台播放、通知栏控制、锁屏控制，这些需要额外的 Capacitor 插件。
- 播放依赖上游音乐接口，上游偶尔返回 502 时歌词页与播放器用例需要重跑。

## 内置接口服务

APK 可以选择在应用进程内运行网易云接口服务，不需要电脑常驻。

实现方式：

- `android/app/src/main/jniLibs/arm64-v8a/libnode.so` 是 nodejs-mobile 18.20.4 的 Node 运行时。
- `libnodejsbridge.so` 由 `android/app/src/main/cpp/native-lib.cpp` 编译，调用 `node::Start` 并把 stdout/stderr 转到 logcat。
- `NodeRunner.java` 在 `MainActivity.onCreate` 里启动后台线程，把 `assets/nodejs` 复制到 `filesDir/nodejs` 后执行 `main.js`。
- `assets/nodejs/main.js` 启动 `@neteaseapireborn/api`（3001）并加一层 CORS 代理（3000），WebView 访问 `http://127.0.0.1:3000`。

构建产物：

- `app-debug.apk`（arm64，约 94MB）包含完整依赖，安装后服务随应用启动与退出。
- 去掉 `jniLibs`、`assets/nodejs` 与 `MainActivity` 里的 `NodeRunner.start` 调用后得到纯 UI 版（约 6.6MB），接口地址需要在设置页填写。

限制：x86_64 的 libnode 依赖 AVX，而当前软件模拟器（QEMU TCG）不提供 AVX，加载 `main.js` 时会在 Buffer 路径崩溃。ARM64 真机不经过该代码路径。模拟器只用于验证 UI 层。


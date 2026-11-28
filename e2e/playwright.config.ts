import path from 'path';
import { defineConfig } from '@playwright/test';

// 项目根目录：配置放在 e2e 下，webServer 与输出目录都以仓库根为基准
const projectRoot = path.resolve(__dirname, '..');

export default defineConfig({
  testDir: path.join(__dirname, 'tests'),
  // 测试产物集中放在 .dev 下，仓库已忽略该目录
  outputDir: path.join(projectRoot, '.dev', 'e2e-artifacts'),
  // 上游接口偶尔 60s 级超时，单条用例给足时间，瞬时抖动由 retries 覆盖
  timeout: 180_000,
  expect: {
    timeout: 30_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.02,
    },
  },
  fullyParallel: true,
  workers: 3,
  retries: 2,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:20201',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
    // 本机系统 DNS 不可用，显式给 Chromium 配置音乐 CDN 与接口域名的解析结果
    launchOptions: {
      args: [
        '--host-resolver-rules=MAP *.music.126.net 116.196.153.243, MAP *.music.163.com 220.197.30.67, MAP music.163.com 112.132.229.119',
      ],
    },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      // 本地接口服务：接口进程监听 3001，3000 端口提供带 CORS 的代理
      command: 'bash scripts/dev-api.sh',
      cwd: projectRoot,
      url: 'http://127.0.0.1:3000/personalized?limit=3',
      reuseExistingServer: true,
      timeout: 180_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // 开发服务器：首次编译较慢，等待时间与接口服务保持一致
      command:
        "bash -c 'source scripts/env.sh && DEV_SERVER_PORT=20201 yarn serve'",
      cwd: projectRoot,
      url: 'http://127.0.0.1:20201',
      reuseExistingServer: true,
      timeout: 180_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});

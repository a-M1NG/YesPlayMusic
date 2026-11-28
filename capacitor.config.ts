import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.yesplaymusic.mobile',
  appName: 'YesPlayMusic',
  webDir: 'dist',
  android: {
    // WebView 使用 https://localhost 作为来源，路由与本地资源都以该来源为准
    androidScheme: 'https',
    // 接口服务运行在局域网的 http 地址上，https 页面加载 http 资源需要通过混合内容检查
    allowMixedContent: true,
  },
  server: {
    // 允许 WebView 发起明文 http 请求
    cleartext: true,
  },
};

export default config;

import router from '@/router';
import { doLogout, getCookie } from '@/utils/auth';
import { isNativePlatform } from '@/utils/platform';
import axios from 'axios';

let baseURL = '';
// Web 和 Electron 跑在不同端口避免同时启动时冲突
if (process.env.IS_ELECTRON) {
  if (process.env.NODE_ENV === 'production') {
    baseURL = process.env.VUE_APP_ELECTRON_API_URL;
  } else {
    baseURL = process.env.VUE_APP_ELECTRON_API_URL_DEV;
  }
} else {
  baseURL = process.env.VUE_APP_NETEASE_API_URL;
}

// 设置由 Vuex 插件持久化在 localStorage，首次启动时可能还没有写入
const readSettings = () => JSON.parse(localStorage.getItem('settings') || '{}');

// 内置接口服务的固定地址：随应用启动的 Node 服务监听在这个端口
const EMBEDDED_API_BASE_URL = 'http://127.0.0.1:3000';

// 原生壳优先使用内置服务，其次是设置页填写的地址，最后回落到构建时注入的地址
const getNativeBaseURL = () => {
  if (process.env.VUE_APP_EMBEDDED_API === '1') return EMBEDDED_API_BASE_URL;
  const apiBaseUrl = (readSettings().apiBaseUrl || '').trim();
  return apiBaseUrl.length ? apiBaseUrl : process.env.VUE_APP_NETEASE_API_URL;
};

const service = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 15000,
});

service.interceptors.request.use(function (config) {
  // 每次请求都重新解析地址，设置页保存后无需重启应用即可生效
  const effectiveBaseURL = isNativePlatform ? getNativeBaseURL() : baseURL;
  config.baseURL = effectiveBaseURL;

  if (!config.params) config.params = {};
  if (config.downloadRequest && config.params.cookie === '') {
    config.withCredentials = false;
  }
  if (effectiveBaseURL.length) {
    if (
      effectiveBaseURL[0] !== '/' &&
      !process.env.IS_ELECTRON &&
      !Object.prototype.hasOwnProperty.call(config.params, 'cookie') &&
      getCookie('MUSIC_U')
    ) {
      config.params.cookie = `MUSIC_U=${getCookie('MUSIC_U')};`;
    }
  } else {
    console.error("You must set up the baseURL in the service's config");
  }

  if (!process.env.IS_ELECTRON && !config.url.includes('/login')) {
    config.params.realIP = '211.161.244.70';
  }

  // Force real_ip
  const settings = readSettings();
  if (process.env.VUE_APP_REAL_IP) {
    config.params.realIP = process.env.VUE_APP_REAL_IP;
  } else if (settings.enableRealIP) {
    config.params.realIP = settings.realIP;
  }

  const proxy = settings.proxyConfig;
  if (['HTTP', 'HTTPS'].includes(proxy?.protocol)) {
    config.params.proxy = `${proxy.protocol}://${proxy.server}:${proxy.port}`;
  }

  return config;
});

// 内置接口服务启动需要几秒，首屏请求比服务就绪早时自动重试
const RETRY_COUNT = 7;
const RETRY_DELAY_MS = 800;

service.interceptors.response.use(
  response => {
    const res = response.data;
    return res;
  },
  async error => {
    const config = error.config;
    if (
      config &&
      !config.downloadRequest &&
      !config.signal?.aborted &&
      isNativePlatform &&
      !error.response
    ) {
      config.__retryCount = config.__retryCount || 0;
      if (config.__retryCount < RETRY_COUNT) {
        config.__retryCount += 1;
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
        return service(config);
      }
    }

    /** @type {import('axios').AxiosResponse | null} */
    let response;
    let data;
    // 下载请求自行处理授权、限流和重试，匿名请求失败不应清除当前登录信息。
    if (error.config?.downloadRequest) {
      return Promise.reject(error);
    }
    if (error === 'TypeError: baseURL is undefined') {
      response = error;
      data = error;
      console.error("You must set up the baseURL in the service's config");
    } else if (error.response) {
      response = error.response;
      data = response.data;
    }

    if (
      response &&
      typeof data === 'object' &&
      data.code === 301 &&
      data.msg === '需要登录'
    ) {
      console.warn('Token has expired. Logout now!');

      // 登出帳戶
      doLogout();

      // 導向登入頁面
      if (process.env.IS_ELECTRON === true) {
        router.push({ name: 'loginAccount' });
      } else {
        router.push({ name: 'login' });
      }
    }

    return Promise.reject(error);
  }
);

export default service;

/* eslint-disable no-console */

import { register } from 'register-service-worker';
import { isNativePlatform } from '@/utils/platform';

// Service Worker 只服务于浏览器版本；Electron 与 Capacitor 原生壳都不注册
if (!process.env.IS_ELECTRON && !isNativePlatform) {
  register(`${process.env.BASE_URL}service-worker.js`, {
    ready() {
      // console.log(
      //   "App is being served from cache by a service worker.\n" +
      //     "For more details, visit https://goo.gl/AFskqB"
      // );
    },
    registered() {
      // console.log("Service worker has been registered.");
    },
    cached() {
      // console.log("Content has been cached for offline use.");
    },
    updatefound() {
      // console.log("New content is downloading.");
    },
    updated() {
      // console.log("New content is available; please refresh.");
    },
    offline() {
      // console.log(
      //   "No internet connection found. App is running in offline mode."
      // );
    },
    error(error) {
      console.error('Error during service worker registration:', error);
    },
  });
}

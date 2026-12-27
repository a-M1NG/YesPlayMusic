// 应用内置的网易云接口服务：接口进程监听 3001，对外的 3000 端口补齐 CORS 供 WebView 访问。
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');

// Android 上 /tmp 不可写，把 Node 与接口包的临时目录改到应用私有目录
const tmpDir = path.resolve(__dirname, 'tmp');
if (!fs.existsSync(tmpDir)) {
  fs.mkdirSync(tmpDir, { recursive: true });
}
process.env.TMPDIR = tmpDir;
process.env.TMP = tmpDir;
os.tmpdir = () => tmpDir;

const { serveNcmApi } = require('@neteaseapireborn/api');

const API_PORT = 3001;
const PORT = 3000;

const createProxy = () => {
  const app = express();
  // 专用接口必须先于通用 CORS 和代理注册，拒绝的请求不能继续转发。
  const { registerDownloads } = require('./downloads/service.cjs');
  registerDownloads(app, express);

  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET,POST,PUT,DELETE,OPTIONS'
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      req.headers['access-control-request-headers'] ||
        'Content-Type, Authorization, X-Requested-With'
    );
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use((req, res) => {
    const proxyReq = http.request(
      {
        host: '127.0.0.1',
        port: API_PORT,
        method: req.method,
        path: req.originalUrl,
        headers: { ...req.headers, host: '127.0.0.1:' + API_PORT },
      },
      proxyRes => {
        const headers = { ...proxyRes.headers };
        delete headers['access-control-allow-origin'];
        delete headers['access-control-allow-credentials'];
        delete headers['access-control-allow-headers'];
        delete headers['access-control-allow-methods'];
        res.writeHead(proxyRes.statusCode, headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', error => {
      if (res.headersSent) {
        res.destroy(error);
        return;
      }
      res.status(502).json({ code: 502, msg: error.message });
    });
    req.pipe(proxyReq);
  });

  return app;
};

const start = async () => {
  await serveNcmApi({ port: API_PORT, host: '127.0.0.1', checkVersion: false });
  console.log('[node] ncm api ready on 127.0.0.1:' + API_PORT);
  createProxy().listen(PORT, '127.0.0.1', () => {
    console.log('[node] proxy ready on 127.0.0.1:' + PORT);
  });
};

start().catch(error => {
  console.error('[node] start failed', error);
  process.exit(1);
});

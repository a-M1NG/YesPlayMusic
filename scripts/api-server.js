// 启动网易云接口服务：接口进程监听 3001，对外的 3000 端口由 Express 代理承担。
// 代理逐条补齐 CORS 响应头；携带 Cookie 的跨域请求不能用通配来源，
// 因此有 Origin 时回显来源，否则让 curl 之类的工具也能看到 CORS 头。
// 系统 DNS 不可达时改用公共 DNS 解析。Node 的 http 请求走 dns.lookup，
// 而 setServers 只影响 dns.resolve*，这里用 resolve4 的结果接管 lookup。
const FALLBACK_DNS_SERVERS = process.env.FALLBACK_DNS_SERVERS;
if (FALLBACK_DNS_SERVERS) {
  const dns = require('dns');
  dns.setServers(FALLBACK_DNS_SERVERS.split(',').filter(Boolean));
  const originalLookup = dns.lookup;
  const addressCache = new Map();
  const CACHE_TTL_MS = 60000;
  const isAddress = hostname =>
    hostname === 'localhost' ||
    /^[\d.]+$/.test(hostname) ||
    hostname.includes(':');

  dns.lookup = function lookup(hostname, options, callback) {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    if (isAddress(hostname)) return originalLookup(hostname, opts, cb);

    const reply = addresses => {
      if (opts && opts.all) {
        return cb(
          null,
          addresses.map(address => ({ address, family: 4 }))
        );
      }
      cb(null, addresses[0], 4);
    };

    const cached = addressCache.get(hostname);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return reply(cached.addresses);
    }

    dns.resolve4(hostname, (error, addresses) => {
      if (error || !addresses || addresses.length === 0) {
        return originalLookup(hostname, opts, cb);
      }
      addressCache.set(hostname, { addresses, at: Date.now() });
      reply(addresses);
    });
  };
  console.log('[dns] 备用 DNS:', dns.getServers().join(','));
}

const http = require('http');
const express = require('express');
const { serveNcmApi } = require('@neteaseapireborn/api');

const API_PORT = 3001;
const PORT = 3000;
const VERIFY_ORIGIN = 'https://localhost';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const request = ({ port, method = 'GET', path = '/', headers = {} }) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path, headers },
      res => {
        res.resume();
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });

const fetchBody = ({ port, path }) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: 'GET', path },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            buffer: Buffer.concat(chunks),
          })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });

const waitForApi = async () => {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      await request({
        port: API_PORT,
        method: 'OPTIONS',
        path: '/search',
        headers: { Origin: VERIFY_ORIGIN },
      });
      return;
    } catch (error) {
      await sleep(200);
    }
  }
  throw new Error(`接口服务在 30 秒内没有在 ${API_PORT} 端口就绪`);
};

const probeApiCors = async () => {
  const { headers } = await request({
    port: API_PORT,
    method: 'OPTIONS',
    path: '/search',
    headers: {
      Origin: VERIFY_ORIGIN,
      'Access-Control-Request-Method': 'GET',
    },
  });
  return headers['access-control-allow-origin'];
};

// 开发与测试环境的上游响应缓存。上游偶发超时，同一接口的重复请求直接复用最近一次成功响应，
// 避免测试被网络抖动打断。timestamp 与 realIP 不参与缓存键，否则每次请求都会被当成新的。
const API_CACHE_TTL_MS = Number(process.env.API_CACHE_TTL_MS || 0);
const apiResponseCache = new Map();

const buildApiCacheKey = rawUrl => {
  const parsed = new URL(rawUrl, 'http://127.0.0.1');
  parsed.searchParams.delete('timestamp');
  parsed.searchParams.delete('realIP');
  parsed.searchParams.sort();
  return `${parsed.pathname}?${parsed.searchParams.toString()}`;
};

const readApiCache = key => {
  const entry = apiResponseCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > API_CACHE_TTL_MS) {
    apiResponseCache.delete(key);
    return null;
  }
  return entry;
};

// 逐条转发到 3001，并统一改写 CORS 头
const createProxy = () => {
  const app = express();

  app.use((req, res, next) => {
    if (req.headers.origin) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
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
    const cacheable = req.method === 'GET' && API_CACHE_TTL_MS > 0;
    const cacheKey = cacheable ? buildApiCacheKey(req.originalUrl) : null;
    if (cacheable) {
      const hit = readApiCache(cacheKey);
      if (hit) {
        res.writeHead(hit.status, hit.headers);
        res.end(hit.body);
        return;
      }
    }

    const proxyReq = http.request(
      {
        host: '127.0.0.1',
        port: API_PORT,
        method: req.method,
        path: req.originalUrl,
        headers: {
          ...req.headers,
          host: `127.0.0.1:${API_PORT}`,
          'x-forwarded-for': req.socket.remoteAddress || '',
          'x-forwarded-proto': 'http',
        },
      },
      proxyRes => {
        // 上游的 CORS 头在这里统一丢弃，避免出现重复头
        const headers = { ...proxyRes.headers };
        delete headers['access-control-allow-origin'];
        delete headers['access-control-allow-credentials'];
        delete headers['access-control-allow-headers'];
        delete headers['access-control-allow-methods'];
        const shouldCache =
          cacheable &&
          proxyRes.statusCode >= 200 &&
          proxyRes.statusCode < 300;
        if (!shouldCache) {
          res.writeHead(proxyRes.statusCode, headers);
          proxyRes.pipe(res);
          return;
        }
        const chunks = [];
        proxyRes.on('data', chunk => chunks.push(chunk));
        proxyRes.on('end', () => {
          const body = Buffer.concat(chunks);
          apiResponseCache.set(cacheKey, {
            status: proxyRes.statusCode,
            headers,
            body,
            at: Date.now(),
          });
          res.writeHead(proxyRes.statusCode, headers);
          res.end(body);
        });
      }
    );

    proxyReq.on('error', error => {
      if (res.headersSent) {
        res.destroy(error);
        return;
      }
      res
        .status(502)
        .json({ code: 502, msg: `接口服务不可用: ${error.message}` });
    });
    req.pipe(proxyReq);
  });

  return app;
};

const verifyCors = async () => {
  const { headers } = await request({
    port: PORT,
    method: 'OPTIONS',
    path: '/search',
    headers: {
      Origin: VERIFY_ORIGIN,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  const expected = {
    'access-control-allow-origin': VERIFY_ORIGIN,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'content-type',
  };
  for (const [name, value] of Object.entries(expected)) {
    if (headers[name] !== value) {
      throw new Error(`CORS 校验失败: ${name}=${headers[name]}，期望 ${value}`);
    }
  }
  console.log(`CORS 校验通过: ${VERIFY_ORIGIN} 可以携带 Cookie 访问接口`);
};

const main = async () => {
  const apiApp = await serveNcmApi({ port: API_PORT, checkVersion: false });
  await waitForApi();

  const upstreamOrigin = await probeApiCors();
  console.log(
    upstreamOrigin
      ? `接口自身返回 CORS 头（${upstreamOrigin}），3000 端口代理统一改写为请求来源`
      : '接口未返回 CORS 头，由 3000 端口代理补齐'
  );

  const proxy = createProxy();
  const proxyServer = await new Promise((resolve, reject) => {
    const server = proxy.listen(PORT, () => resolve(server));
    server.on('error', reject);
  });
  console.log(
    `接口服务已就绪: http://0.0.0.0:${PORT} -> http://127.0.0.1:${API_PORT}`
  );

  await verifyCors();

  // 预热常用接口，把上游响应放进缓存；失败不阻塞启动，测试时再按需重试
  const warmUp = async () => {
    const paths = [
      '/personalized?limit=10',
      '/toplist',
      '/toplist/artist',
      '/album/new?area=all&limit=10',
      '/playlist/detail?id=5278068783',
    ];
    for (const path of paths) {
      try {
        await fetchBody({ port: PORT, path });
        console.log('[warmup]', path);
      } catch (error) {
        console.log('[warmup] 失败', path, error.message);
      }
    }
    try {
      const { buffer } = await fetchBody({
        port: PORT,
        path: '/playlist/detail?id=5278068783',
      });
      const data = JSON.parse(buffer.toString());
      const track = data.playlist?.tracks?.[0];
      const trackID = track?.id || data.playlist?.trackIds?.[0]?.id;
      if (trackID) {
        await fetchBody({ port: PORT, path: `/song/url?id=${trackID}` });
        await fetchBody({ port: PORT, path: `/lyric/new?id=${trackID}` });
        console.log('[warmup] 首曲', trackID);
      }
    } catch (error) {
      console.log('[warmup] 首曲失败', error.message);
    }
  };
  warmUp();

  const shutdown = () => {
    proxyServer.close(() => {
      apiApp.server.close(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
};

main().catch(error => {
  console.error(error);
  process.exit(1);
});

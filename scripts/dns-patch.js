// 系统 DNS 不可达时，用公共 DNS 接管 dns.lookup，供 yarn、npm 与构建工具使用。
// 由 scripts/env.sh 通过 NODE_OPTIONS=--require 加载，只影响当前 shell 启动的 Node 进程。
const dns = require('dns');

const servers = (process.env.FALLBACK_DNS_SERVERS || '223.5.5.5,119.29.29.29')
  .split(',')
  .map(item => item.trim())
  .filter(Boolean);
if (servers.length === 0) return;

dns.setServers(servers);

const originalLookup = dns.lookup;
const cache = new Map();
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

  const cached = cache.get(hostname);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return reply(cached.addresses);
  }

  dns.resolve4(hostname, (error, addresses) => {
    if (error || !addresses || addresses.length === 0) {
      return originalLookup(hostname, opts, cb);
    }
    cache.set(hostname, { addresses, at: Date.now() });
    reply(addresses);
  });
};

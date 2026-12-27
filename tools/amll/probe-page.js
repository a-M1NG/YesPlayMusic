// 公用的 CDP 连接，只选择 DSH_PAGE_MATCH 指定的本机页面。
const WebSocket = require('ws');
const { once } = require('events');

function pageContext() {
  const component = document.querySelector('.amll-lyric-player-host')?.__vue__;
  const player = component?.player;
  return {
    component,
    player,
    root: player?.getElement(),
    store: document.querySelector('#app')?.__vue__?.$store,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  };
}

async function withPage(callback) {
  const port = Number(process.argv[2] || 9333);
  const match = process.env.DSH_PAGE_MATCH || '20201';
  const list = await (
    await fetch('http://127.0.0.1:' + port + '/json/list')
  ).json();
  const target = list.find(
    item => item.type === 'page' && item.url.includes(match)
  );
  if (!target) throw Error('没有找到匹配的页面 ' + match);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, 'open');
  const pending = new Map();
  let id = 0;
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) throw Error('调试连接已断开');
      pending.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  socket.on('message', raw => {
    const reply = JSON.parse(raw);
    const call = pending.get(reply.id);
    if (!call) return;
    pending.delete(reply.id);
    if (reply.error) call.reject(Error(reply.error.message));
    else call.resolve(reply.result);
  });
  const disconnect = error => {
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  };
  socket.on('close', () => disconnect(Error('调试连接已断开')));
  socket.on('error', disconnect);
  // 函数以源码形式传到页面端执行，不捕获 Node 端闭包。
  async function evaluate(fn, arg) {
    const reply = await send('Runtime.evaluate', {
      expression:
        '(' + fn + ') ((' + pageContext + ')(), ' + JSON.stringify(arg) + ')',
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (reply.exceptionDetails)
      throw Error(
        reply.exceptionDetails.exception?.description ||
          reply.exceptionDetails.text
      );
    return reply.result.value;
  }
  try {
    await send('Runtime.enable');
    return await callback(evaluate, send);
  } finally {
    socket.close();
  }
}

function runProbe(fn) {
  withPage(fn).catch(error => {
    console.error('测量失败', error.message);
    process.exitCode = 1;
  });
}

module.exports = { runProbe, withPage };

#!/usr/bin/env node
const http = require('http');
const { Phone } = require('./lib/phone');

function usage() {
  console.log(`用法:
  node index.js [--port 18081] [--host 127.0.0.1] [--verbose]

  --port <port>       监听端口，默认 18081
  --host <host>       监听地址，默认 127.0.0.1
  --verbose           输出请求明细
  --help              显示本帮助

API（JSON）:
  GET    /state                    读取手机当前状态
  GET    /events                   读取小程序对手机状态的动作记录
  DELETE /events                   清空动作记录
  GET    /notifications            读取 shell 发给 client 的通知
  DELETE /notifications            清空通知
  GET    /requests                 读取 shell 发给后端的出站请求
  DELETE /requests                 清空出站请求记录
  POST   /token                    { token, baseUrl?, schoolCode?, userInfo? }
  POST   /device                   { brand?, model?, system?, buildId? }
  POST   /logout                   退出登录
  POST   /location                 { latitude, longitude, accuracy?, speed?, altitude? }
  POST   /accelerometer            { x, y, z, timestamp? }
  POST   /gyroscope                { x, y, z, timestamp? }
  POST   /auto-push                { gps?, gpsInterval?, sensors?, sensorInterval?, jitter? }
  POST   /autorun                  { action?: start|stop, paceSec?, jitter?, stopEvery?, stopDuration?, loop?, externalForce?, internalForce? }
  POST   /autorun/guides           { latitude, longitude }
  DELETE /autorun/guides           清空引导点
  POST   /signals                  { gps?, sensors? }
  POST   /camera                   { base64 } 或 { path }
  DELETE /camera                   清空照片
  POST   /scan                     { result } 下一次扫码返回值
  DELETE /scan                     清空扫码返回值
  GET    /route                    加载并返回当前任务和路线（开跑前）?runType=0
  GET    /view                     读取当前页面的渲染树和原生 UI 状态
  POST   /event                    回传页面事件 { type, path, detail }
  POST   /modal                    响应弹窗 { id, confirm }
  POST   /tabbar                   切换 tab { index }
  POST   /back                     返回上一页
  POST   /pull-refresh             触发当前页下拉刷新
  POST   /run                      { runType?, lineId?, faceChecks?, offsiteGuard? }
  POST   /run/stop                 结束并提交
`);
}

function parseArgs(argv) {
  const opts = { port: 18081, host: '127.0.0.1', verbose: false };
  const need = (i, name) => {
    if (i + 1 >= argv.length) throw new Error(name + ' 需要一个值');
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--port') { opts.port = Number(need(i, a)); i++; continue; }
    if (a === '--host') { opts.host = need(i, a); i++; continue; }
    if (a === '--verbose') { opts.verbose = true; continue; }
    throw new Error('未知参数: ' + a);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error('--port 必须是 1-65535');
  return opts;
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

function viewSafe(value, seen) {
  if (value === null) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') return Number.isFinite(value) ? value : null;
  if (type !== 'object') return undefined;
  if (seen.has(value)) return undefined;
  if (Array.isArray(value)) {
    seen.add(value);
    const out = value.map((item) => viewSafe(item, seen));
    seen.delete(value);
    return out;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return undefined;
  seen.add(value);
  const out = {};
  for (const key of Object.keys(value)) {
    const safe = viewSafe(value[key], seen);
    if (safe !== undefined) out[key] = safe;
  }
  seen.delete(value);
  return out;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 20 * 1024 * 1024) {
        reject(Object.assign(new Error('请求体超过 20MB'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function createServer(phone) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      const method = req.method;
      if (method === 'GET' && pathname === '/state') {
        return send(res, 200, phone.snapshot());
      }
      if (method === 'GET' && pathname === '/events') {
        return send(res, 200, { events: phone.events });
      }
      if (method === 'DELETE' && pathname === '/events') {
        phone.events.length = 0;
        return send(res, 200, { events: [] });
      }
      if (method === 'GET' && pathname === '/notifications') {
        return send(res, 200, { notifications: phone.notifications });
      }
      if (method === 'DELETE' && pathname === '/notifications') {
        phone.notifications.length = 0;
        return send(res, 200, { notifications: [] });
      }
      if (method === 'GET' && pathname === '/requests') {
        return send(res, 200, { outbound: phone.requests });
      }
      if (method === 'DELETE' && pathname === '/requests') {
        phone.requests.length = 0;
        return send(res, 200, { outbound: [] });
      }
      if (method === 'GET' && pathname === '/route') {
        return send(res, 200, await phone.loadRoute({ runType: url.searchParams.get('runType') }));
      }
      if (method === 'GET' && pathname === '/view') {
        return send(res, 200, viewSafe(phone.miniapp.snapshotView(), new Set()));
      }
      const body = (method === 'GET' || method === 'DELETE') ? {} : await readJson(req);
      let result;
      if (method === 'POST' && pathname === '/event') return send(res, 200, viewSafe(phone.miniapp.dispatchEvent(body), new Set()));
      if (method === 'POST' && pathname === '/modal') return send(res, 200, Object.assign(phone.miniapp.respondModal(body), viewSafe(phone.miniapp.snapshotView(), new Set())));
      if (method === 'POST' && pathname === '/tabbar') {
        phone.miniapp.tapTab(body.index);
        return send(res, 200, viewSafe(phone.miniapp.snapshotView(), new Set()));
      }
      if (method === 'POST' && pathname === '/back') {
        await phone.miniapp.navigateBack(body.delta);
        return send(res, 200, viewSafe(phone.miniapp.snapshotView(), new Set()));
      }
      if (method === 'POST' && pathname === '/pull-refresh') {
        phone.miniapp.triggerPullDownRefresh();
        return send(res, 200, viewSafe(phone.miniapp.snapshotView(), new Set()));
      }
      if (method === 'POST' && pathname === '/token') result = await phone.setToken(body);
      else if (method === 'POST' && pathname === '/device') result = phone.setDevice(body);
      else if (method === 'POST' && pathname === '/logout') result = phone.logout();
      else if (method === 'POST' && pathname === '/location') result = phone.setLocation(body);
      else if (method === 'POST' && pathname === '/accelerometer') result = phone.setSensor('accelerometer', body);
      else if (method === 'POST' && pathname === '/gyroscope') result = phone.setSensor('gyroscope', body);
      else if (method === 'POST' && pathname === '/auto-push') result = phone.setAutoPush(body);
      else if (method === 'POST' && pathname === '/autorun') result = phone.setAutoRun(body);
      else if (method === 'POST' && pathname === '/autorun/guides') result = phone.setAutoRunGuide(body);
      else if (method === 'DELETE' && pathname === '/autorun/guides') result = phone.clearAutoRunGuides();
      else if (method === 'POST' && pathname === '/signals') result = phone.setSignals(body);
      else if (method === 'POST' && pathname === '/camera') result = phone.setCamera(body);
      else if (method === 'DELETE' && pathname === '/camera') result = phone.clearCamera();
      else if (method === 'POST' && pathname === '/scan') result = phone.setScan(body);
      else if (method === 'DELETE' && pathname === '/scan') result = phone.clearScan();
      else if (method === 'POST' && pathname === '/run') result = await phone.startRun(body);
      else if (method === 'POST' && pathname === '/run/stop') result = await phone.stopRun();
      else return send(res, 404, { error: '没有这个接口: ' + method + ' ' + pathname });
      return send(res, 200, result);
    } catch (e) {
      const status = e && e.status || 500;
      console.error('失败:', e && e.message || e);
      return send(res, status, { error: String(e && e.message || e) });
    }
  });
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      usage();
    } else {
      const phone = new Phone({ verbose: opts.verbose });
      const server = createServer(phone);
      server.listen(opts.port, opts.host, () => {
        console.log('phone server on http://' + opts.host + ':' + opts.port);
        console.log('先 POST /token 设置登录态，再 POST /run 开始');
      });
      process.on('SIGINT', () => server.close(() => process.exit(130)));
    }
  } catch (e) {
    console.error('失败: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}

module.exports = { createServer };

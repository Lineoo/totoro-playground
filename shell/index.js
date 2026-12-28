#!/usr/bin/env node
const http = require('http');
const { Phone } = require('./lib/phone');

function usage() {
  console.log(`用法:
  node index.js [--port 18081] [--host 127.0.0.1] [--base-url <url>] [--verbose]

  --port <port>       监听端口，默认 18081
  --host <host>       监听地址，默认 127.0.0.1
  --base-url <url>    固定学校后端地址，之后 POST /token 不会自动切换
  --verbose           输出请求明细
  --help              显示本帮助

API（JSON）:
  GET    /_debug/state             读取手机当前状态
  GET    /_debug/requests          最近的出站和入站网络请求记录
  POST   /token                    { token, baseUrl?, schoolCode?, userInfo? }
  POST   /logout                   退出登录
  POST   /location                 { latitude, longitude, accuracy?, speed?, altitude? }
  POST   /accelerometer            { x, y, z, timestamp? }
  POST   /gyroscope                { x, y, z, timestamp? }
  POST   /camera                   { base64 } 或 { path }
  DELETE /camera                   清空照片
  GET    /route                    加载并返回当前任务和路线（开跑前）?runType=0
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
    if (a === '--base-url') { opts.baseUrl = need(i, a); i++; continue; }
    if (a === '--verbose') { opts.verbose = true; continue; }
    throw new Error('未知参数: ' + a);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error('--port 必须是 1-65535');
  if (opts.baseUrl && !/^https?:\/\//i.test(opts.baseUrl)) throw new Error('--base-url 必须是 http/https 地址');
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
    let inbound = null;
    const finish = (status, payload) => {
      if (inbound) {
        phone.inbound.push({ ...inbound, response: { status, body: payload } });
        if (phone.inbound.length > 500) phone.inbound.splice(0, phone.inbound.length - 500);
      }
      return send(res, status, payload);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      const method = req.method;
      const debug = pathname.startsWith('/_debug/');
      if (!debug) inbound = { at: Date.now(), method, url: req.url, headers: req.headers, body: null };
      if (method === 'GET' && pathname === '/_debug/state') {
        return finish(200, phone.snapshot());
      }
      if (method === 'GET' && pathname === '/_debug/requests') {
        return finish(200, { outbound: phone.requests, inbound: phone.inbound });
      }
      if (method === 'GET' && pathname === '/route') {
        return finish(200, await phone.loadRoute({ runType: url.searchParams.get('runType') }));
      }
      const body = (method === 'GET' || method === 'DELETE') ? {} : await readJson(req);
      if (inbound) inbound.body = body;
      let result;
      if (method === 'POST' && pathname === '/token') result = await phone.setToken(body);
      else if (method === 'POST' && pathname === '/logout') result = phone.logout();
      else if (method === 'POST' && pathname === '/location') result = phone.setLocation(body);
      else if (method === 'POST' && pathname === '/accelerometer') result = phone.setSensor('accelerometer', body);
      else if (method === 'POST' && pathname === '/gyroscope') result = phone.setSensor('gyroscope', body);
      else if (method === 'POST' && pathname === '/camera') result = phone.setCamera(body);
      else if (method === 'DELETE' && pathname === '/camera') result = phone.clearCamera();
      else if (method === 'POST' && pathname === '/run') result = await phone.startRun(body);
      else if (method === 'POST' && pathname === '/run/stop') result = await phone.stopRun();
      else return finish(404, { error: '没有这个接口: ' + method + ' ' + pathname });
      return finish(200, result);
    } catch (e) {
      const status = e && e.status || 500;
      console.error('失败:', e && e.message || e);
      return finish(status, { error: String(e && e.message || e) });
    }
  });
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      usage();
    } else {
      const phone = new Phone({ baseUrl: opts.baseUrl, verbose: opts.verbose });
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

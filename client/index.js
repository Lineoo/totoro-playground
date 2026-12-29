#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { scanTokens } = require('./tokenScan');

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/miniapp.html': ['miniapp.html', 'text/html; charset=utf-8'],
  '/miniapp.js': ['miniapp.js', 'text/javascript; charset=utf-8'],
};
const LEAFLET_DIST = path.join(__dirname, 'node_modules', 'leaflet', 'dist');
const APP_ROOT = path.join(__dirname, '..', 'app');
let miniappTemplate = null;
const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.map': 'application/json; charset=utf-8',
};

function usage() {
  console.log(`用法:
  node index.js [--port 18082] [--host 127.0.0.1] [--shell http://127.0.0.1:18081] [--backend http://127.0.0.1:18080]

  --port <port>     监听端口，默认 18082
  --host <host>     监听地址，默认 127.0.0.1
  --shell <url>     shell 服务地址，默认 http://127.0.0.1:18081
  --backend <url>   仿真后端地址，默认 http://127.0.0.1:18080
  --help            显示本帮助

网页里的 /api/shell/* 会去掉 /api/shell 后转发到 shell。
/api/backend/* 转发到仿真后端的 /_debug/*。
/api/services 可以查看、启动、停止本机的 shell 和仿真后端。
/api/token-scan 只读扫描本机微信进程内存，返回 WXXCX token 候选（仅 Linux）。`);
}

function isLocalRequest(req) {
  const ip = String(req.socket && req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  return !ip && /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(String(req.headers.host || ''));
}

function parseArgs(argv) {
  const opts = { port: 18082, host: '127.0.0.1', shell: 'http://127.0.0.1:18081', backend: 'http://127.0.0.1:18080' };
  const need = (i, name) => {
    if (i + 1 >= argv.length) throw new Error(name + ' 需要一个值');
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--port') { opts.port = Number(need(i, a)); i++; continue; }
    if (a === '--host') { opts.host = need(i, a); i++; continue; }
    if (a === '--shell') { opts.shell = need(i, a); i++; continue; }
    if (a === '--backend') { opts.backend = need(i, a); i++; continue; }
    throw new Error('未知参数: ' + a);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error('--port 必须是 1-65535');
  if (!/^https?:\/\//i.test(opts.shell)) throw new Error('--shell 必须是 http/https 地址');
  if (!/^https?:\/\//i.test(opts.backend)) throw new Error('--backend 必须是 http/https 地址');
  opts.shell = opts.shell.replace(/\/+$/, '');
  opts.backend = opts.backend.replace(/\/+$/, '');
  return opts;
}

function send(res, status, body, type) {
  const text = Buffer.isBuffer(body) ? body : typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': type || 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function localTarget(url) {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  if (u.protocol !== 'http:' || (u.pathname !== '/' && u.pathname !== '')) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return null;
  return { host: host === 'localhost' ? '127.0.0.1' : host, port: Number(u.port || 80) };
}

function createManager(shell, backend) {
  const entries = new Map();
  for (const def of [
    { key: 'shell', url: shell, script: path.join(__dirname, '..', 'shell', 'index.js'), health: '/state' },
    { key: 'backend', url: backend, script: path.join(__dirname, '..', 'backend', 'index.js'), health: '/_debug/requests' },
  ]) {
    entries.set(def.key, { ...def, target: localTarget(def.url), child: null, alive: false, stopping: false, error: null });
  }

  function entry(key) {
    const e = entries.get(key);
    if (!e) throw Object.assign(new Error('没有这个服务: ' + key), { status: 404 });
    return e;
  }

  async function reachable(e) {
    try {
      await fetch(e.url + e.health, { signal: AbortSignal.timeout(500) });
      return true;
    } catch (err) {
      return false;
    }
  }

  function waitExit(child, ms) {
    return new Promise((resolve) => {
      let timer;
      const done = () => { clearTimeout(timer); child.removeListener('exit', done); resolve(true); };
      timer = setTimeout(() => { child.removeListener('exit', done); resolve(false); }, ms);
      child.once('exit', done);
    });
  }

  async function waitReady(e) {
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (!e.alive) return false;
      if (await reachable(e)) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  }

  function spawnChild(e, args) {
    e.stopping = false;
    e.error = null;
    const child = spawn(process.execPath, [e.script, '--host', e.target.host, '--port', String(e.target.port), ...(args || [])], {
      cwd: path.dirname(e.script),
      stdio: 'ignore',
    });
    e.child = child;
    e.alive = true;
    child.once('error', (err) => {
      e.alive = false;
      e.error = String(err && err.message || err);
    });
    child.once('exit', (code, signal) => {
      e.alive = false;
      e.child = null;
      if (!e.stopping && code) e.error = '进程退出，code=' + code + (signal ? ' signal=' + signal : '');
      e.stopping = false;
    });
  }

  async function status(e) {
    const running = e.alive || await reachable(e);
    return {
      name: e.key,
      url: e.url,
      local: !!e.target,
      owned: e.alive,
      running,
      pid: e.alive ? e.child.pid : null,
      error: running ? null : (e.error || null),
    };
  }

  async function allStatus() {
    const list = await Promise.all([...entries.values()].map(status));
    return Object.fromEntries(list.map((s) => [s.name, s]));
  }

  async function start(key, options) {
    const e = entry(key);
    if (e.alive) throw Object.assign(new Error(key + ' 已在运行'), { status: 409 });
    if (!e.target) throw Object.assign(new Error('只能管理本机 http 地址: ' + e.url), { status: 400 });
    if (await reachable(e)) throw Object.assign(new Error(key + ' 已在运行（不是 client 启动的）'), { status: 409 });
    const args = [];
    if (key === 'shell' && options && options.baseUrl) {
      const baseUrl = String(options.baseUrl).trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(baseUrl)) throw Object.assign(new Error('baseUrl 必须是 http/https 地址'), { status: 400 });
      args.push('--base-url', baseUrl);
    }
    spawnChild(e, args);
    if (!await waitReady(e)) {
      const message = e.error || '启动超时';
      await stop(key);
      throw Object.assign(new Error('启动 ' + key + ' 失败: ' + message), { status: 502 });
    }
    return status(e);
  }

  async function stop(key) {
    const e = entry(key);
    if (!e.alive) return status(e);
    e.stopping = true;
    const child = e.child;
    child.kill('SIGTERM');
    if (!await waitExit(child, 3000)) {
      child.kill('SIGKILL');
      await waitExit(child, 1000);
    }
    e.stopping = false;
    return status(e);
  }

  return {
    allStatus,
    start,
    stop,
    async stopAll() {
      await Promise.all([...entries.values()].filter((e) => e.alive).map((e) => stop(e.key).catch(() => {})));
    },
  };
}

function createServer(shell, backend) {
  backend = (backend || 'http://127.0.0.1:18080').replace(/\/+$/, '');
  const manager = createManager(shell, backend);
  async function forward(req, res, target, label) {
    const headers = {};
    if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const body = hasBody ? await readBody(req, 25 * 1024 * 1024) : undefined;
    let upstream;
    try {
      upstream = await fetch(target, {
        method: req.method,
        headers,
        body: body && body.length ? body : undefined,
        signal: AbortSignal.timeout(60000),
      });
    } catch (e) {
      return send(res, 502, { error: '连接 ' + label + ' 失败 (' + target + '): ' + (e && e.message || e) });
    }
    const text = await upstream.text();
    return send(res, upstream.status, text, upstream.headers.get('content-type') || 'application/json; charset=utf-8');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      if (req.method === 'GET' && STATIC[pathname]) {
        const [file, type] = STATIC[pathname];
        const data = fs.readFileSync(path.join(__dirname, 'public', file));
        return send(res, 200, data, type);
      }

      if (req.method === 'GET' && pathname.startsWith('/leaflet/')) {
        const file = path.resolve(LEAFLET_DIST, '.' + pathname.slice('/leaflet'.length));
        if (!file.startsWith(LEAFLET_DIST + path.sep)) return send(res, 404, { error: '没有这个页面: ' + pathname });
        try {
          return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
        } catch (e) {
          return send(res, 404, { error: '没有这个文件: ' + pathname });
        }
      }

      if (req.method === 'GET' && pathname === '/miniapp/template.js') {
        if (!miniappTemplate) miniappTemplate = fs.readFileSync(path.join(APP_ROOT, 'app-wxss.js'));
        return send(res, 200, miniappTemplate, 'text/javascript; charset=utf-8');
      }

      if (req.method === 'GET' && (pathname.startsWith('/icon/') || pathname.startsWith('/miniapp-assets/'))) {
        const rel = pathname.startsWith('/icon/') ? pathname : pathname.slice('/miniapp-assets'.length);
        const file = path.resolve(APP_ROOT, '.' + rel);
        if (!file.startsWith(APP_ROOT + path.sep)) return send(res, 404, { error: '没有这个文件: ' + pathname });
        try {
          return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
        } catch (e) {
          return send(res, 404, { error: '没有这个文件: ' + pathname });
        }
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        return send(res, 200, { shell, backend });
      }

      if (pathname === '/api/token-scan' && req.method === 'POST') {
        if (!isLocalRequest(req)) return send(res, 403, { error: 'token 扫描仅允许本机访问' });
        return send(res, 200, await scanTokens());
      }

      if (pathname === '/api/services' && req.method === 'GET') {
        return send(res, 200, { services: await manager.allStatus() });
      }

      const serviceRoute = pathname.match(/^\/api\/services\/([^/]+)\/(start|stop)$/);
      if (serviceRoute && req.method === 'POST') {
        let body = {};
        if (serviceRoute[2] === 'start') {
          const raw = await readBody(req, 1024 * 1024);
          if (raw.length) {
            try { body = JSON.parse(raw.toString('utf8')); } catch (e) {
              return send(res, 400, { error: '请求体不是合法 JSON' });
            }
          }
        }
        const service = serviceRoute[2] === 'start' ? await manager.start(serviceRoute[1], body) : await manager.stop(serviceRoute[1]);
        return send(res, 200, { service, services: await manager.allStatus() });
      }

      if (pathname.startsWith('/api/backend/')) {
        return forward(req, res, backend + '/_debug' + pathname.slice('/api/backend'.length) + url.search, '仿真后端');
      }

      if (!pathname.startsWith('/api/shell/')) return send(res, 404, { error: '没有这个页面: ' + pathname });

      return forward(req, res, shell + pathname.slice('/api/shell'.length) + url.search, 'shell');
    } catch (e) {
      const status = e && e.status || 500;
      console.error('失败:', e && e.message || e);
      return send(res, status, { error: String(e && e.message || e) });
    }
  });
  server.manager = manager;
  return server;
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      usage();
    } else {
      const server = createServer(opts.shell, opts.backend);
      server.listen(opts.port, opts.host, () => {
        console.log('client on http://' + opts.host + ':' + opts.port + ' -> shell ' + opts.shell + ' / backend ' + opts.backend);
      });
      const shutdown = () => server.manager.stopAll().finally(() => process.exit(130));
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    }
  } catch (e) {
    console.error('失败: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}

module.exports = { createServer };

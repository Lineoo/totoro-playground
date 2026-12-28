#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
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
/api/backend/* 转发到仿真后端的 /_debug/*。`);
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

function createServer(shell, backend) {
  backend = (backend || 'http://127.0.0.1:18080').replace(/\/+$/, '');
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

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      if (req.method === 'GET' && STATIC[pathname]) {
        const [file, type] = STATIC[pathname];
        const data = fs.readFileSync(path.join(__dirname, 'public', file));
        return send(res, 200, data, type);
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        return send(res, 200, { shell, backend });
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
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      usage();
    } else {
      const server = createServer(opts.shell, opts.backend);
      server.listen(opts.port, opts.host, () => {
        console.log('远程遥控 on http://' + opts.host + ':' + opts.port + ' -> shell ' + opts.shell + ' / backend ' + opts.backend);
      });
      process.on('SIGINT', () => server.close(() => process.exit(130)));
    }
  } catch (e) {
    console.error('失败: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}

module.exports = { createServer };

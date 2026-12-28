#!/usr/bin/env node
const http = require('http');

const MAX_REQUESTS = 500;
const MAX_BODY = 20 * 1024 * 1024;

const ROUTE = [];
for (let i = 0; i <= 10; i++) ROUTE.push({ latitude: 32.0 + i * 0.00005, longitude: 118.0 });

function task() {
  return {
    id: 'task-mock', paperId: 'task-mock', taskId: 'task-mock', name: 'Mock 测试任务',
    mileage: 0.05, minTime: 10, maxTime: 600,
    startDate: '2020-01-01', endDate: '2099-12-31', runTimeRuleList: [],
    offsetRange: 100, faceFlag: '0', fitDegree: 0.6,
    runPointList: [
      { pointId: 'route-mock', name: 'Mock 路线', pointList: ROUTE },
    ],
  };
}

function reply(res, body, status) {
  const text = JSON.stringify(body);
  res.writeHead(status || 200, { 'content-type': 'application/json;charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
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

function parseBody(buffer, contentType) {
  if (!buffer.length) return null;
  const text = buffer.toString('utf8');
  if (/json/i.test(contentType || '')) {
    try { return JSON.parse(text); } catch (e) {}
  }
  return text;
}

function originOf(req) {
  const host = req.headers.host || '127.0.0.1';
  return /^https?:\/\//i.test(host) ? host : 'http://' + host;
}

function answer(pathname, origin) {
  if (pathname === '/wxapi/platform/active/getSunRunSchoolList') {
    return { body: [{ schoolCode: '99999', schoolName: 'Mock 大学', domainUrl: origin }] };
  }
  if (pathname === '/wxxcx/platform/serverlist/GetStudentInfoByToken') {
    return { code: 0, obj: { snCode: 'mock001', studentName: 'Mock 学生', schoolCode: '99999', schoolCampusCode: '1', schoolName: 'Mock 大学' } };
  }
  if (pathname === '/wxxcx/platform/camera/currentTimeMillis') return { status: '00', body: Date.now() };
  if (pathname === '/wxxcx/platform/sunrunFace/selectSunRunStartConfiguration') {
    return { status: '00', body: { sunrunPointShowOff: '0', sunrunStartFace: '0', sunrunPointRandom: '0', freeRunOff: '0' } };
  }
  if (pathname === '/wxxcx/endurance/getHomeSummary') return { status: '00', body: { enduranceRunEnable: '1', freeRunOff: '0' } };
  if (pathname === '/wxxcx/sunrun/getSunrunPaper') return { status: '00', code: 0, getSunrunPaperResponseList: [task()] };
  if (pathname === '/wxxcx/platform/camera/getCameraConfig') return { status: '00', body: { flag: false, allCount: 0 }, data: [] };
  if (pathname === '/wxxcx/platform/sunrunFace/selectSunRunRandomConfiguration') {
    return { status: '00', body: { startDistance: 200, checkDistance: 230, offsetDistance: 30 } };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/startUpNote') return { status: '00' };
  if (pathname === '/wxxcx/sunrun/getRunBegin') {
    return { code: 0, scantronId: 'mock-scantron-1', allCount: 0, nullCount: 0, alreadyCount: 0, cameraExist: '0', warnFlag: '0', warnType: '0' };
  }
  if (pathname === '/wxxcx/sunrun/getRunPointList' || pathname === '/wxxcx/sunrun/getRunPointListAbnormal') {
    return { status: '00', code: 0, allCount: 0, alreadyCount: 0, nullCount: 0, abnormalPointType: 0 };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/selectFaceMiddleStatus') return { status: '00', body: '0' };
  if (pathname === '/wxxcx/platform/sunrunFace/faceMiddleStart') return { status: '00' };
  if (pathname === '/wxxcx/platform/sunrunFace/checkFaceMiddleSunRun') return { status: '00' };
  if (pathname === '/wxxcx/platform/sunrunFace/checkFaceStartSunRun') return { status: '00' };
  if (pathname === '/wxxcx/sunrun/sunRunExercises') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/platform/recrecord/sunRunExercisesDetail') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/platform/serverlist/getAppFrontPage') return { code: 0, obj: {} };
  if (pathname === '/wxxcx/sunrun/getSunrunPaperList') return { status: '00', body: [task()] };
  return { status: '00', code: 0, msg: 'backend: ' + pathname };
}

function createServer(opts) {
  const o = opts || {};
  const requests = [];

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/_debug/requests') {
        if (req.method === 'GET') return reply(res, { inbound: requests });
        if (req.method === 'DELETE') {
          requests.length = 0;
          return reply(res, { inbound: requests });
        }
        return reply(res, { error: '只支持 GET / DELETE' }, 405);
      }

      const buffer = (req.method === 'GET' || req.method === 'HEAD') ? Buffer.alloc(0) : await readBody(req);
      const body = parseBody(buffer, req.headers['content-type']);
      const response = answer(url.pathname, originOf(req));
      requests.push({ at: Date.now(), method: req.method, url: req.url, headers: req.headers, body, response: { status: 200, body: response } });
      if (requests.length > MAX_REQUESTS) requests.shift();
      if (o.log) console.log(new Date().toISOString(), req.method, req.url);

      return reply(res, response, 200);
    } catch (e) {
      const status = e && e.status || 500;
      console.error('backend 失败:', e && e.message || e);
      return reply(res, { error: String(e && e.message || e) }, status);
    }
  });
}

function usage() {
  console.log(`用法:
  node index.js [--port 18080] [--host 127.0.0.1] [--quiet]

  --port <port>     监听端口，默认 18080
  --host <host>     监听地址，默认 127.0.0.1
  --quiet           不输出收到的请求
  --help            显示本帮助

调试 API:
  GET    /_debug/requests   读取最近的请求（最多 500 条）
  DELETE /_debug/requests   清空记录`);
}

function parseArgs(argv) {
  const opts = { port: 18080, host: '127.0.0.1', log: true };
  const need = (i, name) => {
    if (i + 1 >= argv.length) throw new Error(name + ' 需要一个值');
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--port') { opts.port = Number(need(i, a)); i++; continue; }
    if (a === '--host') { opts.host = need(i, a); i++; continue; }
    if (a === '--quiet') { opts.log = false; continue; }
    throw new Error('未知参数: ' + a);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error('--port 必须是 1-65535');
  return opts;
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      usage();
    } else {
      const server = createServer({ log: opts.log });
      server.listen(opts.port, opts.host, () => {
        console.log('backend server on http://' + opts.host + ':' + opts.port);
        console.log('调试数据: GET http://' + opts.host + ':' + opts.port + '/_debug/requests');
      });
      process.on('SIGINT', () => server.close(() => process.exit(130)));
    }
  } catch (e) {
    console.error('失败: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}

module.exports = { createServer };

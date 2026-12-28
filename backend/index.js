#!/usr/bin/env node
const http = require('http');

const MAX_REQUESTS = 500;
const MAX_BODY = 20 * 1024 * 1024;

const STUDENT = {
  snCode: 'mock001', studentName: 'Mock 学生',
  schoolCode: '99999', schoolCampusCode: '1', schoolName: 'Mock 大学',
};
const TASK_ID = 'task-mock';
const ROUTE_ID = 'route-mock';
const TASK_MILEAGE = 0.05;
const TASK_FIT_DEGREE = 0.6;
const TASK_MAX_TIME = 600;
const ROUTE_POINTS = [];
for (let i = 0; i <= 10; i++) ROUTE_POINTS.push({ latitude: 32.0 + i * 0.00005, longitude: 118.0 });

function task() {
  return {
    id: TASK_ID, paperId: TASK_ID, taskId: TASK_ID, name: 'Mock 测试任务',
    mileage: TASK_MILEAGE, minTime: 10, maxTime: TASK_MAX_TIME,
    startDate: '2020-01-01', endDate: '2099-12-31', runTimeRuleList: [],
    offsetRange: 100, faceFlag: '0', fitDegree: TASK_FIT_DEGREE,
    runPointList: [{
      taskId: TASK_ID, pointId: ROUTE_ID, pointName: 'Mock 路线',
      latitude: ROUTE_POINTS[0].latitude, longitude: ROUTE_POINTS[0].longitude,
      allCount: 0, pointList: ROUTE_POINTS,
    }],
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

function tokenOf(req, body) {
  const auth = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (match && match[1].trim()) return match[1].trim();
  if (body && typeof body === 'object' && typeof body.token === 'string' && body.token.trim()) return body.token.trim();
  return '';
}

function parseUsedTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const match = /^(\d+):(\d{2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function fail(msg, extra) {
  return Object.assign({ status: '01', code: 1, msg }, extra);
}

function submitMain(state, req, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('请求体必须是 JSON 对象');
  if (!tokenOf(req, body)) return fail('缺少登录 token');
  const session = state.sessions.get(String(body.scantronId || ''));
  if (!session) return fail('跑步编号不存在或已过期');
  if (session.main) return fail('本次跑步成绩已提交');
  if (body.runType !== undefined && String(body.runType) !== session.apiRunType) return fail('跑步类型与本次跑步不一致');
  if (session.runType !== 2 && body.taskId !== undefined && String(body.taskId) !== session.taskId) return fail('任务与本次跑步不一致');
  if (body.stuNumber !== undefined && String(body.stuNumber) !== STUDENT.snCode) return fail('成绩归属不匹配', { status: '-14' });
  if (body.schoolCode !== undefined && String(body.schoolCode) !== STUDENT.schoolCode) return fail('成绩归属不匹配', { status: '-14' });
  const km = Number(body.km);
  if (!(km >= 0)) return fail('里程字段无效');
  const usedTime = parseUsedTime(body.usedTime);
  if (!(usedTime > 0)) return fail('用时字段无效');
  if (usedTime > TASK_MAX_TIME * 60) return fail('用时超过任务上限');
  if (session.runType !== 2) {
    if (km < TASK_MILEAGE) return fail('里程未达到任务要求');
    const fit = Number(body.fitDegree);
    if (!(fit >= TASK_FIT_DEGREE)) return fail('路线相似度未达到任务要求');
  }
  session.main = { at: Date.now(), body };
  return { status: '00', code: 0, msg: '提交成功' };
}

function submitDetail(state, req, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('请求体必须是 JSON 对象');
  if (!tokenOf(req, body)) return fail('缺少登录 token');
  const session = state.sessions.get(String(body.scantronId || ''));
  if (!session) return fail('跑步编号不存在或已过期');
  if (!session.main) return fail('还没有提交主成绩');
  if (session.detail) return fail('本次跑步轨迹已提交');
  if (!Array.isArray(body.pointList)) return fail('缺少轨迹点');
  if (session.runType !== 2 && body.pointList.length === 0) return fail('缺少轨迹点');
  session.detail = { at: Date.now(), body };
  return { status: '00', code: 0, msg: '提交成功' };
}

function stateSnapshot(state) {
  const sessions = Array.from(state.sessions.values());
  const current = task();
  const route = current.runPointList[0];
  return {
    student: STUDENT,
    task: {
      id: current.id, name: current.name, mileage: current.mileage,
      minTime: current.minTime, maxTime: current.maxTime, fitDegree: current.fitDegree,
      routeId: route.pointId, routeName: route.pointName, routePointCount: route.pointList.length,
    },
    runs: {
      seq: state.runSeq,
      total: sessions.length,
      mainSubmitted: sessions.filter((s) => s.main).length,
      detailSubmitted: sessions.filter((s) => s.detail).length,
      sessions: sessions.map((s) => ({
        scantronId: s.scantronId,
        runType: s.runType,
        apiRunType: s.apiRunType,
        taskId: s.taskId,
        lineId: s.lineId,
        createdAt: s.createdAt,
        main: s.main ? {
          at: s.main.at, km: s.main.body.km,
          usedTime: s.main.body.usedTime, fitDegree: s.main.body.fitDegree,
        } : null,
        detail: s.detail ? {
          at: s.detail.at,
          pointCount: Array.isArray(s.detail.body.pointList) ? s.detail.body.pointList.length : 0,
        } : null,
      })),
    },
  };
}

function answer(pathname, origin, req, body, state) {
  if (pathname === '/wxapi/platform/active/getSunRunSchoolList') {
    return { body: [{ schoolCode: STUDENT.schoolCode, schoolName: STUDENT.schoolName, domainUrl: origin }] };
  }
  if (pathname === '/wxxcx/platform/serverlist/GetStudentInfoByToken') {
    return { code: 0, obj: STUDENT };
  }
  if (pathname === '/wxxcx/platform/serverlist/getLesseeServerByNewDecode') {
    return { code: 0, status: '00', token: 'mock-token-' + (++state.tokenSeq), schoolBaseUrl: origin };
  }
  if (pathname === '/wxxcx/platform/camera/currentTimeMillis') return { status: '00', code: 0, body: Date.now() };
  if (pathname === '/wxxcx/platform/sunrunFace/selectSunRunStartConfiguration') {
    return { status: '00', body: { sunrunPointShowOff: '0', sunrunStartFace: '0', sunrunPointRandom: '0', freeRunOff: '0' } };
  }
  if (pathname === '/wxxcx/endurance/getHomeSummary') {
    return { status: '00', code: 0, body: { enduranceRunEnable: '1', freeRunOff: '0', academicYearCode: '2026-2027', yearBest: null } };
  }
  if (pathname === '/wxxcx/sunrun/getSunrunPaper') return { status: '00', code: 0, getSunrunPaperResponseList: [task()] };
  if (pathname === '/wxxcx/platform/camera/getCameraConfig') return { status: '00', body: { flag: false, allCount: 0 }, data: [] };
  if (pathname === '/wxxcx/platform/camera/getCameraPolling') return { status: '00', code: 0, body: { isPoint: true } };
  if (pathname === '/wxxcx/platform/sunrunFace/selectSunRunRandomConfiguration') {
    return { status: '00', body: { startDistance: 200, checkDistance: 230, offsetDistance: 30 } };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/startUpNote') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/sunrun/getRunBegin') {
    const apiType = body && body.runType !== undefined ? Number(body.runType) : 0;
    if (![0, 1, 2].includes(apiType)) return fail('runType 无效');
    const runType = apiType === 2 ? 3 : apiType === 1 ? 2 : 0;
    if (runType !== 2) {
      if (!body || String(body.paperId) !== TASK_ID) return fail('任务不存在');
      if (String(body.lineId) !== ROUTE_ID) return fail('路线不存在');
    }
    const scantronId = 'mock-scantron-' + (++state.runSeq);
    state.sessions.set(scantronId, {
      scantronId, runType, apiRunType: String(apiType),
      taskId: runType === 2 ? '' : TASK_ID, lineId: runType === 2 ? '' : ROUTE_ID,
      createdAt: Date.now(), main: null, detail: null,
    });
    return {
      status: '00', code: 0, scantronId,
      allCount: 0, nullCount: 0, alreadyCount: 0,
      cameraExist: '0', warnFlag: '0', warnType: '0',
    };
  }
  if (pathname === '/wxxcx/sunrun/getRunPointList' || pathname === '/wxxcx/sunrun/getRunPointListAbnormal') {
    const session = state.sessions.get(String(body && body.scantronId || ''));
    if (!session) return fail('跑步编号不存在或已过期');
    return { status: '00', code: 0, allCount: 0, alreadyCount: 0, nullCount: 0, abnormalPointType: 0 };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/selectFaceMiddleStatus') return { status: '00', body: '0' };
  if (pathname === '/wxxcx/platform/sunrunFace/faceMiddleStart') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/platform/sunrunFace/checkFaceMiddleSunRun') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/platform/sunrunFace/checkFaceStartSunRun') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/sunrun/sunRunExercises') return submitMain(state, req, body);
  if (pathname === '/wxxcx/platform/recrecord/sunRunExercisesDetail') return submitDetail(state, req, body);
  if (pathname === '/wxxcx/sunrun/checkisshoujidaka') return { status: '00', code: 0, isOpen: false };
  if (pathname === '/wxxcx/sunrun/submitshoujidaka') return { status: '00', code: 0 };
  if (pathname === '/wxxcx/endurance/getScantronResult') {
    const session = state.sessions.get(String(body && body.scantronId || ''));
    return {
      status: '00', code: 0,
      body: {
        paperName: task().name,
        score: {
          requiredPoints: 0,
          alreadyPoints: session && session.main ? 1 : 0,
        },
      },
    };
  }
  if (pathname === '/wxxcx/platform/serverlist/getAppFrontPage') {
    return {
      code: 0, status: '00',
      todayTotalKm: '0.00', todayCalorie: '0', sunRunFreeType: 0,
      sunRunInfoVo: { totalMileage: '0.00', usedTime: '00:00:00', avgPace: "0'00\"", calorie: '0' },
      freeRunInfoVo: { totalMileage: '0.00' },
      mornSignData: {},
    };
  }
  if (pathname === '/wxxcx/platform/mornSign/getMornSignPaper') {
    return { status: '00', code: 0, message: '本学校无需签到！', signPointList: [] };
  }
  if (pathname === '/wxxcx/platform/note/selectSunRunNote') return { status: '00', code: 0, body: [] };
  if (pathname === '/wxxcx/sunrun/getSunRunFirstConfiguration') {
    return { status: '00', code: 0, obj: { studentNameLoginType: 1 } };
  }
  if (pathname === '/wxxcx/sunrun/getSunrunPaperList') return { status: '00', code: 0, body: [task()] };
  if (pathname === '/wxxcx/sunrun/getSunrunArch' || pathname === '/wxxcx/sunrun/selectSunRunDayScantronList') {
    return { status: '00', code: 0, body: [] };
  }
  if (pathname === '/wxxcx/sunrun/getTermList' || pathname === '/wxxcx/sunrun/getSchoolTerm' || pathname === '/wxxcx/sunrun/getSchoolMonthByTerm') {
    return { status: '00', code: 0, body: [] };
  }
  return { status: '00', code: 0, msg: 'backend: ' + pathname };
}

function createServer(opts) {
  const o = opts || {};
  const requests = [];
  const state = { sessions: new Map(), runSeq: 0, tokenSeq: 0 };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/_debug/state') {
        if (req.method === 'GET') return reply(res, stateSnapshot(state));
        if (req.method === 'DELETE') {
          state.sessions.clear();
          state.runSeq = 0;
          state.tokenSeq = 0;
          return reply(res, stateSnapshot(state));
        }
        return reply(res, { error: '只支持 GET / DELETE' }, 405);
      }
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
      const response = answer(url.pathname, originOf(req), req, body, state);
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
  GET    /_debug/state      读取模拟状态
  DELETE /_debug/state      重置会话和序号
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
        console.log('调试状态: GET http://' + opts.host + ':' + opts.port + '/_debug/state');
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

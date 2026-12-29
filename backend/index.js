#!/usr/bin/env node
const http = require('http');

const MAX_REQUESTS = 500;
const MAX_BODY = 20 * 1024 * 1024;
const MOCK_UPLOAD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240"><rect width="320" height="240" fill="#d9e3ea"/><circle cx="160" cy="110" r="52" fill="#7b9ab3"/><rect x="70" y="190" width="180" height="18" rx="9" fill="#9db4c6"/></svg>';

const DATA = require('./data.json');
const STUDENT = DATA.student;
const TASK = DATA.task;
const TASK_ID = TASK.id;
const TASK_MILEAGE = TASK.mileage;
const TASK_FIT_DEGREE = TASK.fitDegree;
const TASK_MAX_TIME = TASK.maxTime;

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
  const current = TASK;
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
  const today = new Date();
  const dateText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const morningPoint = TASK.runPointList[0];
  const morningPoints = [
    { taskId: 'morn-mock', pointId: 'morn-mock-1', pointName: '早操打卡点 A', latitude: morningPoint.pointList[0].latitude, longitude: morningPoint.pointList[0].longitude, qrCode: 'MORN-MOCK-1' },
    { taskId: 'morn-mock', pointId: 'morn-mock-2', pointName: '早操打卡点 B', latitude: morningPoint.pointList[2].latitude, longitude: morningPoint.pointList[2].longitude, qrCode: 'MORN-MOCK-2' },
  ];
  const appealRecords = [
    { appealId: 'appeal-mock-1', projectName: '阳光跑', appealStatus: '1', remark: '已补录成绩', paperName: TASK.name, paperId: TASK.id, scantronId: 'mock-scantron-1', appealDate: dateText, beginTime: '08:00:00', appealDescription: '定位异常，申请补录', campusName: STUDENT.schoolName, toltalRun: '3.20' },
    { appealId: 'appeal-mock-2', projectName: '阳光跑', appealStatus: '3', remark: '轨迹证据不足', paperName: TASK.name, paperId: TASK.id, scantronId: '', appealDate: dateText, beginTime: '09:00:00', appealDescription: '想重新提交成绩', campusName: STUDENT.schoolName, toltalRun: '0.00' },
  ];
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
  if (pathname === '/wxxcx/sunrun/getSunrunPaper') return { status: '00', code: 0, getSunrunPaperResponseList: [TASK] };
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
      if (!TASK.runPointList.some((r) => String(r.pointId) === String(body.lineId))) return fail('路线不存在');
    }
    const scantronId = 'mock-scantron-' + (++state.runSeq);
    state.sessions.set(scantronId, {
      scantronId, runType, apiRunType: String(apiType),
      taskId: runType === 2 ? '' : TASK_ID, lineId: runType === 2 ? '' : String(body.lineId),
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
        paperName: TASK.name,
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
    return {
      status: '00', code: 0, message: '', offsetRange: 50,
      startTime: '06:00', endTime: '22:00', dayNeedSignCount: 1, dayCompSignCount: 0, records: [],
      signPointList: morningPoints,
    };
  }
  if (pathname === '/wxxcx/platform/mornSign/morningExercises') return { status: '00', code: 0, msg: '签到成功' };
  if (pathname === '/wxxcx/platform/mornSign/getMornSignArchDetail') {
    return { status: '00', code: 0, completedTimes: 1, incompleteTimes: 0, requireNumber: 1, scoreList: [{ date: dateText, time: '07:00:00' }] };
  }
  if (pathname === '/wxxcx/sunrun/getOtherSportInfo') {
    return {
      status: '00', code: 0,
      body: {
        enabled: true, status: 'none', auditRemark: '', submitCount: 0, maxSubmitCount: 2,
        usedCount: 0, dayLimit: 1, sportDate: dateText, canSubmit: true,
        blockReason: '', images: [], description: '',
      },
    };
  }
  if (pathname === '/wxxcx/sunrun/submitOtherSport') return { status: '00', code: 0, msg: '提交成功' };
  if (pathname === '/wxxcx/sunrun/getAppealList') {
    const project = body && typeof body === 'object' ? String(body.projectName || '') : '';
    return { status: '00', code: 0, recordVos: appealRecords.filter((r) => !project || r.projectName === project) };
  }
  if (pathname === '/wxxcx/sunrun/getAppealById') {
    const id = body && typeof body === 'object' ? String(body.appealId || '') : '';
    const record = appealRecords.find((r) => r.appealId === id) || appealRecords[0];
    return Object.assign({ id: record.appealId, projectId: 'SYSTEM_PRODUCT-20210616000001' }, record);
  }
  if (pathname === '/wxxcx/sunrun/checkAppealLimit') return { status: '00', code: 0, body: { isLimit: false, rejectCount: 0 } };
  if (pathname === '/wxxcx/sunrun/submitAppeal' || pathname === '/wxxcx/sunrun/submitAppealNew') {
    return { status: '00', code: 0, msg: '申诉提交成功' };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/getNoSunRunAppealConfig') {
    return { status: '00', code: 0, body: { noSunRunAppeal: '0', freeAppeal: '0' } };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/appealSunRunFaceOn') {
    return { status: '00', code: 0, body: { sunrunAppealFaceOn: 0, sunrunAppealFaceTime: 0, noSunRunAppeal: '0', freeAppeal: '0' } };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/checkFaceAppealSunRun') return { status: '00', code: 0, obj: 'mock-face-token' };
  if (pathname === '/wxxcx/platform/sunrunFace/checkFace') {
    return { status: '00', code: 0, faceCodeEntityList: [{ status: '1', msg: '校验通过' }] };
  }
  if (pathname === '/wxxcx/platform/sunrunFace/checkFaceSave') {
    return { status: '00', code: 0, obj: { wearGlasses: 0 } };
  }
  if (pathname === '/wxxcx/endurance/getFailRecords') return { status: '00', code: 0, body: [] };
  if (pathname === '/wxxcx/platform/note/selectSunRunNote') return { status: '00', code: 0, body: [] };
  if (pathname === '/wxxcx/sunrun/getSunRunFirstConfiguration') {
    return { status: '00', code: 0, obj: { studentNameLoginType: 1 } };
  }
  if (pathname === '/wxxcx/sunrun/getSunrunPaperList') return { status: '00', code: 0, body: [TASK], sunrunTaskList: [TASK] };
  if (pathname === '/wxxcx/sunrun/getSunrunArch' || pathname === '/wxxcx/sunrun/selectSunRunDayScantronList') {
    return { status: '00', code: 0, body: [] };
  }
  if (pathname === '/wxxcx/sunrun/getTermList') {
    return { status: '00', code: 0, termList: [{ id: 'term-mock', name: '2026-2027 第一学期', isActive: 1 }] };
  }
  if (pathname === '/wxxcx/sunrun/getSchoolTerm') {
    return { status: '00', code: 0, body: [], obj: { id: 'term-mock', name: '2026-2027 第一学期' } };
  }
  if (pathname === '/wxxcx/sunrun/getSchoolMonthByTerm') {
    return {
      status: '00', code: 0, monthList: [
        { monthId: '09', monthName: '9月' }, { monthId: '10', monthName: '10月' },
        { monthId: '11', monthName: '11月' }, { monthId: '12', monthName: '12月' },
      ],
    };
  }
  if (pathname === '/wxxcx/sunrun/getSunrunArch') {
    return {
      status: '00', code: 0, requireNumber: 3, completedTimes: 1, incompleteTimes: 0, totalMileage: '3.20',
      data: [{
        scoreId: 'score-mock-1', paperId: TASK.id, paperName: TASK.name, runType: '0',
        km: '3.20', usedTime: '00:18:30', runTime: '00:18:30', startTmie: `${dateText} 07:00:00`, endTmie: `${dateText} 07:18:30`,
        trajectorySimilary: '0.95', fitDegree: '0.95', flag: '0', passed: '1',
        scorePassType: '1', scorePassRemark: '合格', generateDate: dateText,
      }],
    };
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
      if (url.pathname === '/mock-upload.svg') {
        res.writeHead(200, { 'content-type': 'image/svg+xml', 'content-length': Buffer.byteLength(MOCK_UPLOAD_SVG) });
        res.end(MOCK_UPLOAD_SVG);
        return;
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

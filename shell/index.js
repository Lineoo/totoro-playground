#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { createWx, DEFAULT_BASE } = require('./lib/wx');
const { createPage } = require('./lib/page');
const { Loader } = require('./lib/loader');
const { parseTrack, buildSchedule } = require('./lib/track');

const APPID = 'wx8e8598deed63f9b1';
const APP_SERVICE = path.join(__dirname, '../app/app-service.js');

function usage() {
  console.log(`用法:
  node index.js --token <token> --track <文件> [选项]

必填:
  --token <token>          小程序登录 token（Authorization: Bearer 使用）
  --track <文件>           坐标序列文件：GPX 或每行 "lat,lng[,time]"

常用选项:
  --base-url <url>         学校后端地址，默认 ${DEFAULT_BASE}
  --school-code <code>     未给 base-url 时，先从学校列表自动找 domainUrl
  --run-type <0|2|3>       0 阳光跑任务（默认），2 自由跑，3 自助耐力跑
  --speed <m/s>            坐标无时间戳时的移动速度，默认 3.0
  --min-interval <ms>      相邻坐标最小间隔，默认 200
  --max-interval <ms>      相邻坐标最大间隔，默认 60000
  --user-info <文件>       直接提供学生信息 JSON，跳过 GetStudentInfoByToken
  --no-offsite-guard       关闭离场自动暂停/终止保护
  --keep-face-checks       保留原始人脸检查（壳子无法拍照，通常会卡住）
  --verbose                输出更多请求和轨迹日志
  --help                   显示本帮助
`);
}

function parseArgs(argv) {
  const opts = { runType: 0, speed: 3.0, minInterval: 200, maxInterval: 60000, verbose: false };
  const need = (i, name) => {
    if (i + 1 >= argv.length) throw new Error(name + ' 需要一个值');
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--token') { opts.token = need(i, a); i++; continue; }
    if (a === '--track') { opts.track = need(i, a); i++; continue; }
    if (a === '--base-url') { opts.baseUrl = need(i, a); i++; continue; }
    if (a === '--school-code') { opts.schoolCode = need(i, a); i++; continue; }
    if (a === '--run-type') { opts.runType = Number(need(i, a)); i++; continue; }
    if (a === '--speed') { opts.speed = Number(need(i, a)); i++; continue; }
    if (a === '--min-interval') { opts.minInterval = Number(need(i, a)); i++; continue; }
    if (a === '--max-interval') { opts.maxInterval = Number(need(i, a)); i++; continue; }
    if (a === '--user-info') { opts.userInfo = need(i, a); i++; continue; }
    if (a === '--no-offsite-guard') { opts.noOffsiteGuard = true; continue; }
    if (a === '--keep-face-checks') { opts.keepFaceChecks = true; continue; }
    if (a === '--verbose') { opts.verbose = true; continue; }
    throw new Error('未知参数: ' + a);
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isOk(data) {
  if (!data || typeof data !== 'object') return false;
  const code = data.code === undefined || data.code === null ? '' : String(data.code);
  const status = data.status === undefined || data.status === null ? '' : String(data.status);
  return code === '0' || code === '00' || status === '0' || status === '00';
}

async function fetchJson(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), (options && options.timeout) || 15000);
  try {
    const res = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch (e) {}
    return { statusCode: res.status, data };
  } catch (e) {
    const cause = e && e.cause && (e.cause.code || e.cause.message);
    throw new Error('请求失败 ' + url + ': ' + (e && e.message || e) + (cause ? ' (' + cause + ')' : ''));
  } finally {
    clearTimeout(timer);
  }
}

function normalizeBase(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(s) ? s : '';
}

async function discoverBase(schoolCode) {
  const url = DEFAULT_BASE + '/wxapi/platform/active/getSunRunSchoolList';
  const res = await fetchJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json;charset=UTF-8' },
    body: JSON.stringify({}),
  });
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error('学校列表 HTTP ' + res.statusCode);
  const list = res.data && (res.data.body || res.data.obj || res.data.data);
  if (!Array.isArray(list)) throw new Error('学校列表响应格式异常');
  const hit = list.find((s) => String(s.schoolCode) === String(schoolCode));
  if (!hit) throw new Error('学校列表里没有 schoolCode=' + schoolCode);
  const base = normalizeBase(hit.domainUrl || hit.baseUrl || hit.url);
  if (!base) throw new Error('学校没有 domainUrl');
  return base;
}

async function fetchUserInfo(baseUrl, token) {
  const url = baseUrl + '/wxxcx/platform/serverlist/GetStudentInfoByToken';
  const res = await fetchJson(url, {
    method: 'GET',
    headers: {
      'content-type': 'application/json;charset=UTF-8',
      Authorization: 'Bearer ' + token,
    },
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error('GetStudentInfoByToken HTTP ' + res.statusCode + '，token 可能失效');
  }
  const data = res.data;
  if (!isOk(data)) {
    const msg = data && (data.msg || data.message) || 'token 无效或尚未绑定';
    throw new Error('GetStudentInfoByToken 失败: ' + msg + ' (code=' + (data && data.code) + ', status=' + (data && data.status) + ')');
  }
  let info = data.obj || data.body || data.data;
  if (typeof info === 'string') {
    try { info = JSON.parse(info); } catch (e) { throw new Error('userInfo 不是 JSON 对象'); }
  }
  if (!info || typeof info !== 'object') throw new Error('响应里没有学生信息 obj');
  return info;
}

function readJsonFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('JSON 解析失败: ' + file); }
  if (data && typeof data === 'object' && !data.snCode && data.obj && typeof data.obj === 'object') return data.obj;
  return data;
}

function makeLogger(verbose) {
  return {
    info: (...args) => console.log(...args),
    debug: (...args) => { if (verbose) console.log(...args); },
    error: (...args) => console.error(...args),
  };
}

function modalDecider(o) {
  const confirmText = String(o.confirmText || '');
  if (confirmText.includes('重试提交')) return { confirm: false, cancel: true };
  if (confirmText.includes('去打卡') || confirmText.includes('去核验') || confirmText.includes('去制证')) return { confirm: false, cancel: true };
  return { confirm: true, cancel: false };
}

async function waitFor(fn, timeoutMs, intervalMs) {
  const start = Date.now();
  while (true) {
    let value;
    try { value = fn(); } catch (e) { value = false; }
    if (value) return true;
    if (Date.now() - start >= timeoutMs) return false;
    await sleep(intervalMs || 200);
  }
}

async function waitIdle(runtime, quietMs, timeoutMs) {
  const start = Date.now();
  let zeroSince = 0;
  while (Date.now() - start < timeoutMs) {
    if (runtime.pending() === 0) {
      if (!zeroSince) zeroSince = Date.now();
      if (Date.now() - zeroSince >= quietMs) return true;
    } else {
      zeroSince = 0;
    }
    await sleep(100);
  }
  return false;
}

function applyFaceBypass(page) {
  if (page.data.sunrunConfig) page.data.sunrunConfig.sunrunStartFace = '0';
  if (page.data.sunrunlimiting) page.data.sunrunlimiting.faceFlag = '0';
  page.data.needRandomFaceCheck = false;
  page.data.enduranceWaitingEndFace = false;
  page.pendingFaceCheck = false;
  page._faceExpireTime = 0;

  page.checkFaceMiddleStatusAndTrigger = function () {};
  page.triggerRandomFaceCheck = function () {};
  page.startBackgroundFaceReminder = function () {};
  page.setNextRandomDistance = function () {};
  page.showRandomFaceCameraOnly = function () {};
  page.checkStartFace = function () {};
  page.checkEndFace = function () {};
  page.triggerEnduranceAutoFinish = function (km, timeStr) {
    this._enduranceAutoTriggered = true;
    this._enduranceLockedTimeStr = timeStr || this.data.time_data;
    this.stopRun({ enduranceAuto: true, lockedTimeStr: this._enduranceLockedTimeStr });
  };
}

function applyOffsiteBypass(page) {
  page.isOffsiteGuardApplicableForRoute = function () { return false; };
  page.isOffsiteGuardEnabled = function () { return false; };
  page.shouldMonitorOffsite = function () { return false; };
}

function progressText(page) {
  const d = page.data;
  const parts = [
    d.distance_data + 'km',
    d.time_data,
    d.speed_data,
    '状态=' + d.motion_status,
  ];
  if (d.offsiteAutoPaused) parts.push('离场暂停');
  if (d.manualPauseVisible) parts.push('暂停中');
  if (d.offsiteGuardVisible) parts.push('离场=' + Math.round(Number(d.offsiteDistance) || 0) + 'm');
  return parts.join(' ');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return 0; }
  opts.token = opts.token || process.env.LONGMAO_TOKEN;
  if (!opts.token) throw new Error('缺少 --token（也可以设置环境变量 LONGMAO_TOKEN）');
  opts.token = String(opts.token).trim().replace(/^Bearer\s+/i, '');
  if (!opts.token) throw new Error('token 为空');
  if (!opts.track) throw new Error('缺少 --track');
  if (![0, 2, 3].includes(opts.runType)) throw new Error('--run-type 只能是 0、2、3');
  if (!(opts.speed > 0)) throw new Error('--speed 必须大于 0');
  if (!(opts.minInterval >= 0) || !(opts.maxInterval >= 0)) throw new Error('interval 必须是非负数');

  const trackText = fs.readFileSync(opts.track, 'utf8');
  const points = parseTrack(trackText);
  const schedule = buildSchedule(points, opts);

  if (opts.baseUrl && !normalizeBase(opts.baseUrl)) throw new Error('--base-url 必须是 http/https 地址');
  let baseUrl = normalizeBase(opts.baseUrl) || DEFAULT_BASE;
  if (!opts.baseUrl && opts.schoolCode) {
    console.log('未给 --base-url，按 schoolCode=' + opts.schoolCode + ' 查学校 domainUrl...');
    baseUrl = await discoverBase(opts.schoolCode);
  }

  let userInfo;
  if (opts.userInfo) {
    userInfo = readJsonFile(opts.userInfo);
  } else {
    userInfo = await fetchUserInfo(baseUrl, opts.token);
  }
  if (!userInfo || !userInfo.snCode) throw new Error('学生信息里没有 snCode，无法继续');
  if (!opts.baseUrl) {
    const candidate = normalizeBase(userInfo.schoolBaseUrl || userInfo.domainUrl || userInfo.baseUrl);
    if (candidate && candidate !== baseUrl) {
      console.log('学生信息里带了学校后端，切换到 ' + candidate);
      baseUrl = candidate;
    }
  }

  console.log('学生: ' + (userInfo.studentName || userInfo.name || '(未命名)') + '  snCode=' + userInfo.snCode + '  schoolCode=' + (userInfo.schoolCode || ''));
  console.log('后端: ' + baseUrl);
  console.log('轨迹: ' + points.length + ' 点，节奏模式=' + schedule.mode + '，首点=' + points[0].lat + ',' + points[0].lng);
  if (points.length > 1) {
    const total = schedule.intervals.slice(1).reduce((a, b) => a + b, 0);
    console.log('预计回放时长: ' + (total / 1000).toFixed(1) + ' 秒（按轨迹时间戳，否则按 --speed 计算）');
  }

  const storage = {
    token: opts.token,
    userInfo,
    schoolBaseUrl: baseUrl,
    schoolCodeBase: userInfo.schoolCode || '',
    schoolNameBase: userInfo.schoolName || '',
    hasReadLocationGuide: true,
    vibrate: true,
  };
  const runtime = createWx({
    storage,
    baseUrl,
    initialLocation: { latitude: points[0].lat, longitude: points[0].lng, accuracy: 10, speed: 0 },
    logger: makeLogger(opts.verbose),
    verbose: opts.verbose,
    modalDecider,
  });
  global.wx = runtime.wx;
  global.getApp = () => ({ globalData: { host: baseUrl, userInfo } });
  global.getCurrentPages = () => [];
  global.Page = (cfg) => { global.__capturedPage = cfg; };
  global.App = (cfg) => { global.__capturedApp = cfg; };
  global.Component = () => {};
  global.Behavior = () => {};
  global.getRegExp = (...args) => new RegExp(...args);
  global.getDate = (...args) => new Date(...args);

  const loader = new Loader(APP_SERVICE);
  loader.require('pages/run/index.js');
  if (!global.__capturedPage) throw new Error('没有捕获到 pages/run/index.js 的 Page 配置');
  const page = createPage(global.__capturedPage);

  const cleanup = () => {
    try { if (typeof page.onUnload === 'function') page.onUnload(); } catch (e) { console.error('onUnload 异常:', e); }
  };

  try {
    page.onLoad({ runType: opts.runType });
    if (typeof page.onShow === 'function') page.onShow();
    if (typeof page.onReady === 'function') page.onReady();

    console.log('等待任务和路线加载...');
    let ready = false;
    let freeDetected = false;
    const waitStart = Date.now();
    while (Date.now() - waitStart < 20000) {
      if (page._lineLoadDone && Array.isArray(page.data.columnsLine) && page.data.columnsLine.length > 0) { ready = true; break; }
      if (Number(page.data.runType) === 2 && runtime.pending() === 0 && Date.now() - waitStart > 2000) { freeDetected = true; break; }
      await sleep(200);
    }
    await waitIdle(runtime, 300, 8000);
    const freeRun = freeDetected || Number(page.data.runType) === 2;
    if (!ready && !freeRun) {
      console.log('没有拿到可用路线/任务。当前 columnsLine 数量=' + (Array.isArray(page.data.columnsLine) ? page.data.columnsLine.length : 0));
      if (page.data.sunrunlimiting && Object.keys(page.data.sunrunlimiting).length) {
        console.log('sunrunlimiting=' + JSON.stringify(page.data.sunrunlimiting).slice(0, 500));
      }
      return 1;
    }

    const task = page.data.sunrunlimiting || {};
    const route = page.data.columnsLine[page.data.lineDefaultIndex] || {};
    if (freeRun) {
      console.log('自由跑模式: 不依赖任务和路线，type=' + page.data.runType);
    } else {
      console.log('任务: ' + (task.name || task.taskName || task.paperName || '(未命名)') +
        '  里程=' + (task.mileage || '?') + 'km  时间=' + (task.startDate || '?') + ' ~ ' + (task.endDate || '?'));
      console.log('路线: pointId=' + (route.pointId || '?') + '  点数=' + (Array.isArray(route.pointList) ? route.pointList.length : 0) +
        '  type=' + page.data.runType);
    }
    console.log('服务端配置: startFace=' + ((page.data.sunrunConfig || {}).sunrunStartFace || '0') +
      ' randomFace=' + ((page.data.sunrunConfig || {}).sunrunPointRandom || '0') +
      ' pointShowOff=' + ((page.data.sunrunConfig || {}).sunrunPointShowOff || '0') +
      ' faceFlag=' + (task.faceFlag || '0'));

    if (!opts.keepFaceChecks) {
      applyFaceBypass(page);
      console.log('已跳过客户端人脸检查（无摄像头环境；服务端仍可能要求人脸）');
    }
    if (opts.noOffsiteGuard) {
      applyOffsiteBypass(page);
      console.log('已关闭离场保护');
    }

    console.log('开始跑步...');
    await page.startRun();
    const started = await waitFor(() => page.data.motion_status === 1 || page._runHasFinished, 20000, 200);
    if (!started || page.data.motion_status !== 1) {
      console.log('未能进入跑步状态。motion_status=' + page.data.motion_status + '，scantronId=' + (page.data.scantronId || ''));
      return 1;
    }
    console.log('跑步已开始：scantronId=' + page.data.scantronId);

    let lastPrint = Date.now();
    for (let i = 0; i < points.length; i++) {
      if (i > 0) await sleep(schedule.intervals[i]);
      if (page._runHasFinished) break;
      const p = points[i];
      const location = {
        latitude: p.lat,
        longitude: p.lng,
        accuracy: 10,
        speed: schedule.speeds[i] || 0,
        altitude: 0,
      };
      const handled = runtime.emitLocation(location);
      if (!handled) page.handleLocationChange(location);

      const now = Date.now();
      if (opts.verbose || i === points.length - 1 || now - lastPrint >= 5000) {
        lastPrint = now;
        console.log(`[run ${i + 1}/${points.length}] ${progressText(page)}`);
      }
    }

    if (!page._runHasFinished && !page._isStoppingRun) {
      console.log('轨迹结束，停止并提交...');
      await page.stopRun();
    }
    await waitFor(() => page._runHasFinished || !page._isStoppingRun, 30000, 250);

    const mainReq = [...runtime.requests].reverse().find((r) => String(r.url).includes('/wxxcx/sunrun/sunRunExercises'));
    const detailReq = [...runtime.requests].reverse().find((r) => String(r.url).includes('/wxxcx/platform/recrecord/sunRunExercisesDetail'));
    console.log('');
    console.log('=== 结果 ===');
    console.log('距离: ' + page.data.distance_data + 'km  时间: ' + page.data.time_data + '  配速: ' + page.data.speed_data);
    console.log('轨迹相似度 fitDegree: ' + page.data.fitDegree);
    if (mainReq) {
      const d = mainReq.data || {};
      console.log('主成绩提交: HTTP ' + (mainReq.status || '?') + '  ok=' + isOk(d) + '  code=' + d.code + ' status=' + d.status + ' msg=' + (d.msg || d.message || ''));
    } else {
      console.log('主成绩提交: 没有捕获到 sunRunExercises 请求');
    }
    if (detailReq) {
      const d = detailReq.data || {};
      console.log('轨迹详情提交: HTTP ' + (detailReq.status || '?') + '  ok=' + isOk(d) + '  code=' + d.code + ' status=' + d.status + ' msg=' + (d.msg || d.message || ''));
    } else {
      console.log('轨迹详情提交: 没有捕获到详情请求');
    }
    const localKeys = Array.from(runtime.storage.keys()).filter((k) => String(k).startsWith('RunInfo-'));
    if (localKeys.length) console.log('本地 RunInfo 存根: ' + localKeys.join(', ') + '（成功提交后也会留作云端详情记录）');
    if (mainReq && !isOk(mainReq.data)) return 2;
    return 0;
  } finally {
    cleanup();
  }
}

if (require.main === module) {
  process.on('unhandledRejection', (err) => {
    console.error('未处理 Promise 拒绝:', err);
  });
  main().then((code) => {
    setTimeout(() => process.exit(code || 0), 100);
  }).catch((err) => {
    console.error('失败: ' + (err && err.message ? err.message : err));
    if (process.env.LONGMAO_DEBUG && err && err.stack) console.error(err.stack);
    setTimeout(() => process.exit(1), 100);
  });
}

module.exports = { main };

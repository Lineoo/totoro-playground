const fs = require('fs');
const { createWx, DEFAULT_BASE, clone } = require('./wx');
const { MiniApp, resolveRoute } = require('./miniapp');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GPS_PUSH_INTERVAL = 1000;
const SENSOR_PUSH_INTERVAL = 1000;
const jitter = (scale) => (Math.random() * 2 - 1) * scale;

function error(message, status) {
  return Object.assign(new Error(message), { status: status || 400 });
}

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
    throw error('请求失败 ' + url + ': ' + (e && e.message || e) + (cause ? ' (' + cause + ')' : ''), 502);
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
  if (res.statusCode < 200 || res.statusCode >= 300) throw error('学校列表 HTTP ' + res.statusCode, 502);
  const list = res.data && (res.data.body || res.data.obj || res.data.data);
  if (!Array.isArray(list)) throw error('学校列表响应格式异常', 502);
  const hit = list.find((s) => String(s.schoolCode) === String(schoolCode));
  if (!hit) throw error('学校列表里没有 schoolCode=' + schoolCode, 404);
  const base = normalizeBase(hit.domainUrl || hit.baseUrl || hit.url);
  if (!base) throw error('学校没有 domainUrl', 502);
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
    throw error('GetStudentInfoByToken HTTP ' + res.statusCode + '，token 可能失效', 502);
  }
  const data = res.data;
  if (!isOk(data)) {
    const msg = data && (data.msg || data.message) || 'token 无效或尚未绑定';
    throw error('GetStudentInfoByToken 失败: ' + msg + ' (code=' + (data && data.code) + ', status=' + (data && data.status) + ')', 502);
  }
  let info = data.obj || data.body || data.data;
  if (typeof info === 'string') {
    try { info = JSON.parse(info); } catch (e) { throw error('userInfo 不是 JSON 对象', 502); }
  }
  if (!info || typeof info !== 'object') throw error('响应里没有学生信息 obj', 502);
  return info;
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

class Phone {
  constructor(opts) {
    const o = opts || {};
    this.logger = makeLogger(!!o.verbose);
    this.verbose = !!o.verbose;
    this.basePinned = !!normalizeBase(o.baseUrl);
    this.baseUrl = normalizeBase(o.baseUrl) || DEFAULT_BASE;
    this.page = null;
    this.running = false;
    this.lastGpsEmitAt = 0;
    this.lastSensorEmitAt = 0;
    this.accelerometer = { x: 0.1, y: 0.2, z: 9.8 };
    this.gyroscope = { x: 0, y: 0, z: 0.01 };
    this.sensorBase = {
      accelerometer: clone(this.accelerometer),
      gyroscope: clone(this.gyroscope),
    };
    const platform = {};
    this.platform = platform;
    this.runtime = createWx({
      storage: { hasReadLocationGuide: true, vibrate: true },
      baseUrl: this.baseUrl,
      initialLocation: { latitude: 0, longitude: 0, accuracy: 10, speed: 0 },
      logger: this.logger,
      verbose: this.verbose,
      modalDecider,
      platform,
    });

    const phone = this;
    global.wx = this.runtime.wx;
    global.getRegExp = (...args) => new RegExp(...args);
    global.getDate = (...args) => new Date(...args);

    this.miniapp = new MiniApp(this);
    platform.navigate = (method, url, opts) => {
      if (method === 'navigateTo') return this.miniapp.navigateTo(url);
      if (method === 'redirectTo') return this.miniapp.redirectTo(url);
      if (method === 'switchTab') {
        const from = this.miniapp.current ? this.miniapp.current.route : 'pages/index/index';
        const { route, query } = resolveRoute(from, url);
        return this.miniapp.switchTab(route, query);
      }
      if (method === 'reLaunch') return this.miniapp.reLaunch(url);
      if (method === 'navigateBack') return this.miniapp.navigateBack(opts && opts.delta);
      return null;
    };
    platform.showModal = (opts) => {
      if (this.miniapp.interactive) return this.miniapp.openModal(opts);
      const decision = modalDecider(opts || {});
      return new Promise((resolve) => {
        setImmediate(() => {
          try { if (typeof opts.success === 'function') opts.success(decision); } catch (e) {}
          try { if (typeof opts.complete === 'function') opts.complete(decision); } catch (e) {}
          resolve(decision);
        });
      });
    };
    platform.showToast = (opts) => this.miniapp.showToast(opts);
    platform.showLoading = (opts) => this.miniapp.showLoading(opts);
    platform.hideLoading = () => this.miniapp.hideLoading();
    platform.showTabBar = () => this.miniapp.showTabBar();
    platform.hideTabBar = () => this.miniapp.hideTabBar();
    platform.setNavigationBarTitle = (opts) => this.miniapp.setNavigationBarTitle(opts);
    platform.setNavigationBarColor = (opts) => this.miniapp.setNavigationBarColor(opts);
    platform.stopPullDownRefresh = () => {
      if (this.miniapp.ui) this.miniapp.ui.pullRefreshing = false;
      this.miniapp.revision++;
    };
    platform.pageScrollTo = () => {};
    platform.createMapContext = (id) => this.miniapp.createMapContext(id);
    platform.createSelectorQuery = () => this.miniapp.createSelectorQuery(this.miniapp.current);

    this.gpsTimer = setInterval(() => {
      this.syncRunning();
      if (!this.running || this.runtime.locationHandlers.length === 0) return;
      const now = Date.now();
      if (now - this.lastGpsEmitAt < GPS_PUSH_INTERVAL) return;
      this.lastGpsEmitAt = now;
      this.runtime.emitLocation(this.runtime.state.location);
    }, GPS_PUSH_INTERVAL);
    this.gpsTimer.unref?.();

    this.sensorTimer = setInterval(() => {
      this.syncRunning();
      if (!this.running) return;
      const now = Date.now();
      if (now - this.lastSensorEmitAt < SENSOR_PUSH_INTERVAL) return;
      this.lastSensorEmitAt = now;
      const accBase = this.sensorBase.accelerometer;
      const gyroBase = this.sensorBase.gyroscope;
      const acc = {
        x: accBase.x + jitter(0.08),
        y: accBase.y + jitter(0.08),
        z: accBase.z + jitter(0.12),
      };
      const gyro = {
        x: gyroBase.x + jitter(0.02),
        y: gyroBase.y + jitter(0.02),
        z: gyroBase.z + jitter(0.02),
      };
      this.accelerometer = acc;
      this.gyroscope = gyro;
      this.runtime.emitAccelerometer(clone(acc));
      this.runtime.emitGyroscope(clone(gyro));
    }, SENSOR_PUSH_INTERVAL);
    this.sensorTimer.unref?.();
  }

  get events() { return this.runtime.events; }
  get requests() { return this.runtime.requests; }

  setDevice(input) {
    const o = input || {};
    const updates = {};
    for (const key of ['brand', 'model', 'system', 'buildId', 'xweb', 'mmwebSdk', 'mmwebId']) {
      if (o[key] === undefined) continue;
      const value = String(o[key]).trim();
      if (!value) throw error(key + ' 不能为空');
      updates[key] = value;
    }
    if (Object.keys(updates).length === 0) throw error('至少提供 brand、model、system、buildId、xweb、mmwebSdk、mmwebId 之一');
    this.runtime.setDevice(updates);
    return this.snapshot();
  }

  async setToken(input) {
    const o = input || {};
    const token = String(o.token || '').trim().replace(/^Bearer\s+/i, '');
    if (!token) throw error('token 不能为空');
    const requestBase = normalizeBase(o.baseUrl);
    if (requestBase) this.basePinned = true;
    let baseUrl = requestBase || this.baseUrl;
    if (!requestBase && o.schoolCode) baseUrl = await discoverBase(o.schoolCode);
    let userInfo = o.userInfo;
    if (typeof userInfo === 'string') {
      try { userInfo = JSON.parse(userInfo); } catch (e) { throw error('userInfo 不是合法 JSON'); }
    }
    if (!userInfo) userInfo = await fetchUserInfo(baseUrl, token);
    if (!userInfo || typeof userInfo !== 'object') throw error('userInfo 必须是对象');
    if (!userInfo.snCode) throw error('学生信息里没有 snCode');
    if (!requestBase && !this.basePinned) {
      const candidate = normalizeBase(userInfo.schoolBaseUrl || userInfo.domainUrl || userInfo.baseUrl);
      if (candidate) baseUrl = candidate;
    }
    this.baseUrl = baseUrl;
    this.runtime.baseUrl = baseUrl;
    const storage = this.runtime.storage;
    storage.set('token', token);
    storage.set('userInfo', clone(userInfo));
    storage.set('schoolBaseUrl', baseUrl);
    storage.set('schoolCodeBase', userInfo.schoolCode || '');
    storage.set('schoolNameBase', userInfo.schoolName || '');
    this.miniapp.syncBaseUrl();
    this.miniapp.launchHome();
    return this.snapshot();
  }

  logout() {
    this.syncRunning();
    if (this.running) throw error('正在跑步，不能退出登录', 409);
    const storage = this.runtime.storage;
    for (const key of ['token', 'userInfo', 'schoolBaseUrl', 'schoolCodeBase', 'schoolNameBase']) storage.delete(key);
    this.miniapp.closeAll();
    this.page = null;
    return this.snapshot();
  }

  setLocation(input) {
    const o = input || {};
    const latitude = Number(o.latitude);
    const longitude = Number(o.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw error('latitude/longitude 必须是数字');
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) throw error('latitude/longitude 超出范围');
    const location = {
      latitude,
      longitude,
      accuracy: Number.isFinite(Number(o.accuracy)) ? Number(o.accuracy) : 10,
      speed: Number.isFinite(Number(o.speed)) ? Number(o.speed) : 0,
      altitude: Number.isFinite(Number(o.altitude)) ? Number(o.altitude) : 0,
    };
    const handled = this.runtime.emitLocation(location);
    if (!handled && this.page && typeof this.page.handleLocationChange === 'function') {
      this.page.handleLocationChange(location);
    }
    this.lastGpsEmitAt = Date.now();
    return this.snapshot();
  }

  setSensor(kind, input) {
    const o = input || {};
    const data = { x: Number(o.x), y: Number(o.y), z: Number(o.z) };
    if (![data.x, data.y, data.z].every(Number.isFinite)) throw error('x/y/z 必须是数字');
    if (o.timestamp !== undefined) data.timestamp = Number(o.timestamp);
    if (kind === 'accelerometer') {
      this.accelerometer = data;
      this.sensorBase.accelerometer = clone(data);
      this.lastSensorEmitAt = Date.now();
      this.runtime.emitAccelerometer(clone(data));
    } else {
      this.gyroscope = data;
      this.sensorBase.gyroscope = clone(data);
      this.lastSensorEmitAt = Date.now();
      this.runtime.emitGyroscope(clone(data));
    }
    return this.snapshot();
  }

  setCamera(input) {
    const o = input || {};
    let base64 = o.base64 || o.data || '';
    if (!base64 && o.path) {
      try {
        base64 = fs.readFileSync(String(o.path)).toString('base64');
      } catch (e) {
        throw error('读取照片失败: ' + (e && e.message || e));
      }
    }
    if (!base64) throw error('需要 base64/data 或 path');
    this.runtime.setCamera({ base64 });
    return this.snapshot();
  }

  clearCamera() {
    this.runtime.setCamera(null);
    return this.snapshot();
  }

  async startRun(input) {
    const o = input || {};
    this.syncRunning();
    if (this.running) throw error('已经在运行，先调用 POST /run/stop', 409);
    const runType = o.runType === undefined ? 0 : Number(o.runType);
    if (![0, 2, 3].includes(runType)) throw error('runType 只能是 0、2、3');
    if (!this.runtime.storage.get('token')) throw error('还没有 token，先调用 POST /token');
    if (!this.runtime.storage.get('userInfo')) throw error('还没有学生信息，先调用 POST /token');

    this.running = true;
    try {
      const page = await this.preparePage(runType);
      await this.waitForRoute(page);
      if (o.lineId !== undefined && runType !== 2) {
        const routes = Array.isArray(page.data.columnsLine) ? page.data.columnsLine : [];
        const index = routes.findIndex((r) => String(r.pointId) === String(o.lineId));
        if (index < 0) throw error('路线不存在: ' + o.lineId);
        page.data.lineDefaultIndex = index;
        if (typeof page.getSunRunLine === 'function') page.getSunRunLine(routes[index].pointList);
      }

      if (!o.faceChecks) applyFaceBypass(page);
      if (o.offsiteGuard === false) applyOffsiteBypass(page);

      this.logger.info('开始跑步...');
      this.runtime.state.lastModal = null;
      await page.startRun();
      const started = await waitFor(() => page.data.motion_status === 1 || page._runHasFinished, 20000, 200);
      if (!started || page.data.motion_status !== 1) {
        const modal = this.runtime.state.lastModal;
        const detail = modal ? [modal.title, modal.content].filter(Boolean).join(' - ') : '';
        throw error('未能进入跑步状态（motion_status=' + page.data.motion_status + '）' + (detail ? '：' + detail : ''), 502);
      }
      this.logger.info('跑步已开始: scantronId=' + page.data.scantronId);
      return this.snapshot();
    } catch (e) {
      this.running = false;
      throw e;
    }
  }

  async preparePage(runType) {
    this.runtime.wx.offLocationChange();
    this.runtime.wx.offLocationChangeError();
    this.runtime.wx.offAccelerometerChange();
    this.runtime.wx.offGyroscopeChange();
    const page = this.miniapp.openRunPage(runType);
    this.page = page;
    return page;
  }

  async waitForRoute(page) {
    this.logger.info('等待任务和路线加载...');
    let ready = false;
    let freeDetected = false;
    const waitStart = Date.now();
    while (Date.now() - waitStart < 20000) {
      if (page._lineLoadDone && Array.isArray(page.data.columnsLine) && page.data.columnsLine.length > 0) { ready = true; break; }
      if (Number(page.data.runType) === 2 && this.runtime.pending() === 0 && Date.now() - waitStart > 2000) { freeDetected = true; break; }
      await sleep(200);
    }
    await waitIdle(this.runtime, 300, 8000);
    const freeRun = freeDetected || Number(page.data.runType) === 2;
    if (!ready && !freeRun) {
      const routeCount = Array.isArray(page.data.columnsLine) ? page.data.columnsLine.length : 0;
      throw error('没有拿到可用路线/任务（columnsLine 数量=' + routeCount + '）', 502);
    }
  }

  async loadRoute(input) {
    this.syncRunning();
    if (this.running) throw error('正在跑步，不能加载路线', 409);
    const o = input || {};
    const runType = o.runType === undefined || o.runType === null || o.runType === '' ? 0 : Number(o.runType);
    if (![0, 2, 3].includes(runType)) throw error('runType 只能是 0、2、3');
    if (!this.runtime.storage.get('token')) throw error('还没有 token，先调用 POST /token');
    if (!this.runtime.storage.get('userInfo')) throw error('还没有学生信息，先调用 POST /token');
    const page = await this.preparePage(runType);
    await this.waitForRoute(page);
    return this.routeSnapshot();
  }

  routeSnapshot() {
    const page = this.page;
    if (!page) throw error('路线尚未加载', 409);
    const d = page.data || {};
    const task = d.sunrunlimiting || {};
    const routes = Array.isArray(d.columnsLine) ? d.columnsLine : [];
    return {
      runType: d.runType,
      task: {
        id: task.id || task.paperId || task.taskId || '',
        name: task.name || task.taskName || task.paperName || null,
        mileage: task.mileage,
        fitDegree: task.fitDegree,
      },
      lineDefaultIndex: Number(d.lineDefaultIndex) || 0,
      taskDefaultIndex: Number(d.taskDefaultIndex) || 0,
      routes: routes.map((r) => ({
        id: r.pointId,
        name: r.pointName,
        taskId: r.taskId,
        allCount: r.allCount,
        points: (r.pointList || [])
          .map((p) => [Number(p.latitude), Number(p.longitude)])
          .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])),
      })),
    };
  }

  syncRunning() {
    const runPage = this.miniapp && this.miniapp.tabPages && this.miniapp.tabPages.get('pages/run/index');
    if (runPage && runPage !== this.page) this.page = runPage;
    if (this.page && this.page.data && this.page.data.motion_status === 1) this.running = true;
    if (this.running && this.page && this.page._runHasFinished) this.running = false;
  }

  async stopRun() {
    const page = this.page;
    if (!page) throw error('当前没有运行中的页面');
    if (!page._runHasFinished && !page._isStoppingRun) {
      this.logger.info('停止并提交...');
      await page.stopRun();
    }
    await waitFor(() => page._runHasFinished || !page._isStoppingRun, 30000, 250);
    this.running = false;
    return this.snapshot();
  }

  submission() {
    const pick = (needle) => {
      const req = [...this.runtime.requests].reverse().find((r) => String(r.url).includes(needle));
      if (!req) return null;
      const d = req.data || {};
      return {
        http: req.status || null,
        ok: isOk(d),
        code: d.code,
        status: d.status,
        msg: d.msg || d.message || '',
      };
    };
    return {
      main: pick('/wxxcx/sunrun/sunRunExercises'),
      detail: pick('/wxxcx/platform/recrecord/sunRunExercisesDetail'),
    };
  }

  snapshot() {
    this.syncRunning();
    const page = this.page;
    let run = null;
    if (page) {
      const d = page.data || {};
      const task = d.sunrunlimiting || {};
      const finished = !!page._runHasFinished;
      const stopping = !!page._isStoppingRun;
      const paused = !finished && !stopping && d.motion_status === 2;
      run = {
        active: !finished && !stopping && d.motion_status === 1,
        paused,
        offsitePaused: !!d.offsiteAutoPaused,
        offsiteStatus: d.offsiteStatus || '',
        offsiteTitle: d.offsiteTitle || '',
        offsiteMessage: d.offsiteMessage || '',
        offsiteDistance: d.offsiteDistance,
        offsitePauseRemainText: d.offsitePauseRemainText || '',
        runType: d.runType,
        motion_status: d.motion_status,
        distance_data: d.distance_data,
        time_data: d.time_data,
        speed_data: d.speed_data,
        fitDegree: d.fitDegree,
        scantronId: d.scantronId,
        routeReady: !!page._lineLoadDone,
        routeCount: Array.isArray(d.columnsLine) ? d.columnsLine.length : 0,
        task: task.name || task.taskName || task.paperName || null,
        finished,
        stopping,
      };
    }
    const camera = this.runtime.state.camera;
    return {
      baseUrl: this.baseUrl,
      token: this.runtime.storage.get('token') || '',
      userInfo: this.runtime.storage.get('userInfo') || null,
      device: clone(this.runtime.device),
      userAgent: this.runtime.userAgent(),
      location: clone(this.runtime.state.location),
      accelerometer: clone(this.accelerometer),
      gyroscope: clone(this.gyroscope),
      camera: { ready: !!(camera && camera.base64), bytes: camera && camera.base64 ? camera.base64.length : 0 },
      run,
      submission: this.submission(),
      storageKeys: Array.from(this.runtime.storage.keys()).sort(),
    };
  }
}

module.exports = { Phone };

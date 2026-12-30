const fs = require('fs');
const { createWx, wechatRequest, DEFAULT_BASE, DEFAULT_LOCATION, clone } = require('./wx');
const { MiniApp, resolveRoute } = require('./runtime');
const scenario = require('./scenario');
const { AutoRun } = require('./autorun');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT_DEVICE = {
  brand: 'Xiaomi',
  model: 'Xiaomi 14',
  system: 'Android 14',
  platform: 'android',
  buildId: 'UKQ1.230804.001',
  chromeVersion: '116.0.0.0',
  xweb: '1160065',
  mmwebSdk: '20231202',
  mmwebId: String(1000 + Math.floor(Math.random() * 9000)),
  wechatVersion: '8.0.50',
  wechatBuild: '2701',
  wechatHex: '0x2800323B',
  arch: 'arm64',
  abi: 'arm64',
  language: 'zh_CN',
  netType: '4G',
};
const DEFAULT_SENSOR_PUSH = {
  enabled: true,
  gps: { enabled: true, clock: { mean: 1000, noise: 0 }, positionNoise: 0, accuracyNoise: 0, speedNoise: 0, altitudeNoise: 0 },
  accelerometer: { enabled: true, clock: { mean: 1000, noise: 0 }, noise: 0 },
  gyroscope: { enabled: true, clock: { mean: 1000, noise: 0 }, noise: 0 },
};

function error(message, status) {
  return Object.assign(new Error(message), { status: status || 400 });
}

function isOk(data) {
  if (!data || typeof data !== 'object') return false;
  const code = data.code === undefined || data.code === null ? '' : String(data.code);
  const status = data.status === undefined || data.status === null ? '' : String(data.status);
  return code === '0' || code === '00' || status === '0' || status === '00';
}

async function fetchJson(url, options, userAgent) {
  try {
    const res = await wechatRequest(url, Object.assign({}, options, { userAgent }));
    const text = res.body.toString('utf8');
    let data = text;
    try { data = JSON.parse(text); } catch (e) {}
    return { statusCode: res.statusCode, data };
  } catch (e) {
    const cause = e && (e.code || (e.cause && (e.cause.code || e.cause.message)));
    throw error('请求失败 ' + url + ': ' + (e && e.message || e) + (cause ? ' (' + cause + ')' : ''), 502);
  }
}

function normalizeBase(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(s) ? s : '';
}

async function discoverBase(schoolCode, userAgent) {
  const url = DEFAULT_BASE + '/wxapi/platform/active/getSunRunSchoolList';
  const res = await fetchJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json;charset=UTF-8' },
    body: JSON.stringify({}),
  }, userAgent);
  if (res.statusCode < 200 || res.statusCode >= 300) throw error('学校列表 HTTP ' + res.statusCode, 502);
  const list = res.data && (res.data.body || res.data.obj || res.data.data);
  if (!Array.isArray(list)) throw error('学校列表响应格式异常', 502);
  const hit = list.find((s) => String(s.schoolCode) === String(schoolCode));
  if (!hit) throw error('学校列表里没有 schoolCode=' + schoolCode, 404);
  const base = normalizeBase(hit.domainUrl || hit.baseUrl || hit.url);
  if (!base) throw error('学校没有 domainUrl', 502);
  return base;
}

async function fetchUserInfo(baseUrl, token, userAgent) {
  const url = baseUrl + '/wxxcx/platform/serverlist/GetStudentInfoByToken';
  const res = await fetchJson(url, {
    method: 'GET',
    headers: {
      'content-type': 'application/json;charset=UTF-8',
      Authorization: 'Bearer ' + token,
    },
  }, userAgent);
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

class Phone {
  constructor(opts) {
    const o = opts || {};
    this.logger = makeLogger(!!o.verbose);
    this.verbose = !!o.verbose;
    this.stateInstance = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    this.stateRevision = 0;
    this.baseUrl = DEFAULT_BASE;
    this.device = Object.assign({}, DEFAULT_DEVICE);
    this.deviceDefault = true;
    this.page = null;
    this.running = false;
    this.sensorPush = clone(DEFAULT_SENSOR_PUSH);
    this.sensorPushTimers = [];
    this.sensorPushGeneration = 0;
    this.notifications = [];
    this.accelerometer = { x: 0.1, y: 0.2, z: 9.8 };
    this.gyroscope = { x: 0, y: 0, z: 0.01 };
    this.sensorBase = {
      accelerometer: clone(this.accelerometer),
      gyroscope: clone(this.gyroscope),
    };
    const platform = {};
    this.platform = platform;
    this.runtime = createWx({
      storage: scenario.initialStorage(),
      baseUrl: this.baseUrl,
      initialLocation: clone(DEFAULT_LOCATION),
      logger: this.logger,
      verbose: this.verbose,
      modalDecider: scenario.modalDecider,
      device: this.device,
      userAgent: () => this.userAgent(),
      signals: () => ({
        gps: this.sensorPush.enabled && this.sensorPush.gps.enabled,
        sensors: this.sensorPush.enabled && (this.sensorPush.accelerometer.enabled || this.sensorPush.gyroscope.enabled),
      }),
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
      const decision = scenario.modalDecider(opts || {});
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

    scenario.startSensorPush(this);
    this.autorun = new AutoRun(this);
  }

  get events() { return this.runtime.events; }
  get requests() { return this.runtime.requests; }

  notify(type, label, detail) {
    this.notifications.push({ at: Date.now(), type, label, detail: detail === undefined ? '' : String(detail) });
    if (this.notifications.length > 500) this.notifications.splice(0, this.notifications.length - 500);
  }

  userAgent() {
    const d = this.device;
    return 'Mozilla/5.0 (Linux; ' + d.system + '; ' + d.model + ' Build/' + d.buildId + '; wv) ' +
      'AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/' + d.chromeVersion +
      ' Mobile Safari/537.36 XWEB/' + d.xweb + ' MMWEBSDK/' + d.mmwebSdk + ' MMWEBID/' + d.mmwebId +
      ' MicroMessenger/' + d.wechatVersion + '.' + d.wechatBuild + '(' + d.wechatHex + ')' +
      ' WeChat/' + d.arch + ' Weixin NetType/' + d.netType + ' Language/' + d.language + ' ABI/' + d.abi +
      ' MiniProgramEnv/android';
  }

  setDevice(input) {
    const o = input || {};
    const updates = {};
    const keys = ['brand', 'model', 'system', 'platform', 'buildId', 'chromeVersion', 'xweb', 'mmwebSdk', 'mmwebId',
      'wechatVersion', 'wechatBuild', 'wechatHex', 'arch', 'abi', 'language', 'netType'];
    for (const key of keys) {
      if (o[key] === undefined) continue;
      const value = String(o[key]).trim();
      if (!value) throw error(key + ' 不能为空');
      updates[key] = value;
    }
    if (Object.keys(updates).length === 0) throw error('至少提供 ' + keys.join('、') + ' 之一');
    Object.assign(this.device, updates);
    this.deviceDefault = false;
    return this.snapshot();
  }

  async setToken(input) {
    const o = input || {};
    const token = String(o.token || '').trim().replace(/^Bearer\s+/i, '');
    if (!token) throw error('token 不能为空');
    const requestBase = normalizeBase(o.baseUrl);
    let baseUrl = requestBase || this.baseUrl;
    if (!requestBase && o.schoolCode) baseUrl = await discoverBase(o.schoolCode, this.userAgent());
    let userInfo = o.userInfo;
    if (typeof userInfo === 'string') {
      try { userInfo = JSON.parse(userInfo); } catch (e) { throw error('userInfo 不是合法 JSON'); }
    }
    if (!userInfo) userInfo = await fetchUserInfo(baseUrl, token, this.userAgent());
    if (!userInfo || typeof userInfo !== 'object') throw error('userInfo 必须是对象');
    if (!userInfo.snCode) throw error('学生信息里没有 snCode');
    this.baseUrl = baseUrl;
    this.runtime.baseUrl = baseUrl;
    const storage = this.runtime.storage;
    storage.set('token', token);
    storage.set('userInfo', clone(userInfo));
    storage.set('schoolBaseUrl', baseUrl);
    storage.set('schoolCodeBase', userInfo.schoolCode || '');
    storage.set('schoolNameBase', userInfo.schoolName || '');
    scenario.syncApp(this.miniapp.app, this);
    scenario.launchHome(this.miniapp);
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
    this.runtime.state.location = location;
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
    } else {
      this.gyroscope = data;
      this.sensorBase.gyroscope = clone(data);
    }
    return this.snapshot();
  }

  setSensorPush(input) {
    const o = input || {};
    const readBool = (value, name) => {
      if (typeof value !== 'boolean') throw error(name + ' 必须是布尔值');
      return value;
    };
    const readNumber = (value, name, min, max) => {
      const number = Number(value);
      if (!Number.isFinite(number) || number < min || number > max) throw error(name + ' 必须是 ' + min + '-' + max + ' 的数字');
      return number;
    };
    const updates = {};
    if (o.enabled !== undefined) updates.enabled = readBool(o.enabled, 'enabled');
    for (const key of ['gps', 'accelerometer', 'gyroscope']) {
      if (o[key] === undefined) continue;
      const source = o[key];
      if (!source || typeof source !== 'object' || Array.isArray(source)) throw error(key + ' 必须是对象');
      const channel = {};
      if (source.enabled !== undefined) channel.enabled = readBool(source.enabled, key + '.enabled');
      if (source.clock !== undefined) {
        const clock = source.clock;
        if (!clock || typeof clock !== 'object' || Array.isArray(clock)) throw error(key + '.clock 必须是对象');
        const update = {};
        if (clock.mean !== undefined) update.mean = readNumber(clock.mean, key + '.clock.mean', 20, 60000);
        if (clock.noise !== undefined) update.noise = readNumber(clock.noise, key + '.clock.noise', 0, 60000);
        if (Object.keys(update).length) channel.clock = update;
      }
      if (key === 'gps') {
        if (source.positionNoise !== undefined) channel.positionNoise = readNumber(source.positionNoise, 'gps.positionNoise', 0, 1000);
        if (source.accuracyNoise !== undefined) channel.accuracyNoise = readNumber(source.accuracyNoise, 'gps.accuracyNoise', 0, 1000);
        if (source.speedNoise !== undefined) channel.speedNoise = readNumber(source.speedNoise, 'gps.speedNoise', 0, 1000);
        if (source.altitudeNoise !== undefined) channel.altitudeNoise = readNumber(source.altitudeNoise, 'gps.altitudeNoise', 0, 1000);
      } else if (source.noise !== undefined) {
        channel.noise = readNumber(source.noise, key + '.noise', 0, 1000);
      }
      if (Object.keys(channel).length) updates[key] = channel;
    }
    if (Object.keys(updates).length === 0) throw error('没有可更新的参数');
    if (updates.enabled !== undefined) this.sensorPush.enabled = updates.enabled;
    for (const key of ['gps', 'accelerometer', 'gyroscope']) {
      const update = updates[key];
      if (!update) continue;
      const target = this.sensorPush[key];
      if (update.clock) Object.assign(target.clock, update.clock);
      for (const field of ['enabled', 'positionNoise', 'accuracyNoise', 'speedNoise', 'altitudeNoise', 'noise']) {
        if (update[field] !== undefined) target[field] = update[field];
      }
    }
    scenario.startSensorPush(this);
    return this.snapshot();
  }

  setAutoRun(input) {
    const o = input || {};
    const action = o.action;
    if (action !== undefined && !['start', 'stop'].includes(action)) throw error('action 只能是 start、stop');
    if (action === 'stop') {
      this.autorun.stop('已停止自动跟随');
      return this.snapshot();
    }
    const configKeys = ['paceSec', 'jitter', 'stopEvery', 'stopDuration', 'loop', 'offsetRange'];
    const hasConfig = configKeys.some((key) => o[key] !== undefined);
    if (!hasConfig && action !== 'start') throw error('没有可更新的参数');
    if (hasConfig) this.autorun.configure(o);
    if (action === 'start') this.autorun.start(o.path);
    return this.snapshot();
  }

  setAutoRunPath(input) {
    return this.autorun.setPath(input);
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

  setScan(input) {
    const o = input || {};
    if (o.result === undefined) throw error('需要 result');
    this.runtime.setScan(o.result);
    return this.snapshot();
  }

  clearScan() {
    this.runtime.setScan('');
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
    this.autorun.stop('');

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

      if (!o.faceChecks) scenario.applyFaceBypass(page);
      if (o.offsiteGuard === false) scenario.applyOffsiteBypass(page);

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
    const page = scenario.openRunPage(this.miniapp, runType);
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
    if (this.running) {
      if (!this.page) throw error('当前没有运行中的页面', 409);
      return this.routeSnapshot();
    }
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
    this.autorun.stop('跑步已结束');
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
        mileage: task.mileage,
        finished,
        stopping,
      };
    }
    const camera = this.runtime.state.camera;
    return {
      instance: this.stateInstance,
      revision: ++this.stateRevision,
      baseUrl: this.baseUrl,
      token: this.runtime.storage.get('token') || '',
      userInfo: this.runtime.storage.get('userInfo') || null,
      device: clone(this.device),
      deviceDefault: this.deviceDefault,
      userAgent: this.userAgent(),
      location: clone(this.runtime.state.location),
      accelerometer: clone(this.accelerometer),
      gyroscope: clone(this.gyroscope),
      camera: { ready: !!(camera && camera.base64), bytes: camera && camera.base64 ? camera.base64.length : 0 },
      run,
      autorun: this.autorun.snapshot(),
      sensorPush: clone(this.sensorPush),
      submission: this.submission(),
      storageKeys: Array.from(this.runtime.storage.keys()).sort(),
    };
  }
}

module.exports = { Phone };

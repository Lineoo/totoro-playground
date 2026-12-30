const { clone } = require('./wx');

const ROUTES = { home: 'pages/index/index', run: 'pages/run/index' };

const clockDelay = (clock) => {
  const mean = Math.max(20, Number(clock && clock.mean) || 1000);
  const noise = Math.max(0, Number(clock && clock.noise) || 0);
  return Math.max(20, mean + (Math.random() * 2 - 1) * noise);
};

const noiseValue = (scale) => {
  const value = (Math.random() * 2 - 1) * scale;
  return value === 0 ? scale : value;
};

const noisyVector = (base, scale) => {
  const point = Object.assign({}, base);
  if (!(scale > 0)) return point;
  point.x = base.x + noiseValue(scale);
  point.y = base.y + noiseValue(scale);
  point.z = base.z + noiseValue(scale);
  return point;
};

// TODO: 隐式注入，尚未反馈给 client：预置本地存储跳过定位引导等。
function initialStorage() {
  return { hasReadLocationGuide: true, vibrate: true };
}

// TODO: 隐式注入，尚未反馈给 client：界面未打开时弹窗按此自动决策。
function modalDecider(o) {
  const confirmText = String(o.confirmText || '');
  if (confirmText.includes('重试提交')) return { confirm: false, cancel: true };
  if (confirmText.includes('去打卡') || confirmText.includes('去核验') || confirmText.includes('去制证')) return { confirm: false, cancel: true };
  return { confirm: true, cancel: false };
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

// TODO: 隐式注入，尚未反馈给 client：app.globalData 的默认栏高。
function applyAppDefaults(app) {
  const gd = app && app.globalData;
  if (!gd) return;
  if (gd.StatusBar === undefined) gd.StatusBar = 24;
  if (gd.CustomBar === undefined) gd.CustomBar = 68;
  if (gd.Custom === undefined) gd.Custom = {};
}

function syncApp(app, phone) {
  const gd = app && app.globalData;
  if (!gd) return;
  gd.host = phone.baseUrl;
  gd.userInfo = phone.runtime.storage.get('userInfo') || null;
}

function openRunPage(miniapp, runType) {
  const existing = miniapp.tabPages.get(ROUTES.run);
  if (existing) {
    miniapp.tabPages.delete(ROUTES.run);
    miniapp.stack = miniapp.stack.filter((p) => p !== existing);
    miniapp.closePage(existing);
  }
  const prev = miniapp.current;
  if (prev && prev.route !== ROUTES.run) miniapp.callLifecycle(prev, 'onHide');
  for (const page of miniapp.stack) {
    if (!miniapp.isTabPage(page.route)) miniapp.closePage(page);
  }
  const page = miniapp.createPageInstance(ROUTES.run, { runType });
  miniapp.tabPages.set(ROUTES.run, page);
  miniapp.stack = [page];
  miniapp.current = page;
  miniapp.phone.notify('route', '打开跑步页', `${ROUTES.run} runType=${runType}`);
  return page;
}

function launchHome(miniapp) {
  if (!miniapp.runtime.storage.get('token')) return null;
  const existing = miniapp.tabPages.get(ROUTES.home);
  if (existing && miniapp.current === existing) return existing;
  try {
    const page = miniapp.switchTab(ROUTES.home);
    miniapp.phone.notify('route', '切换到首页', ROUTES.home);
    return page;
  } catch (e) {
    miniapp.logger.error && miniapp.logger.error('打开首页失败:', e && e.stack || e);
    return null;
  }
}

function startSensorPush(phone) {
  for (const entry of phone.sensorPushTimers || []) clearTimeout(entry.timer);
  phone.sensorPushTimers = [];
  const generation = (phone.sensorPushGeneration || 0) + 1;
  phone.sensorPushGeneration = generation;
  const cfg = phone.sensorPush || {};
  if (!cfg.enabled) return;

  const arm = (key, run) => {
    const channel = cfg[key];
    if (!channel || !channel.enabled) return;
    const entry = { timer: null };
    const tick = () => {
      if (phone.sensorPushGeneration !== generation) return;
      run();
      entry.timer = setTimeout(tick, clockDelay(phone.sensorPush[key].clock));
      if (entry.timer.unref) entry.timer.unref();
    };
    entry.timer = setTimeout(tick, clockDelay(channel.clock));
    if (entry.timer.unref) entry.timer.unref();
    phone.sensorPushTimers.push(entry);
  };

  arm('gps', () => {
    const base = Object.assign({ accuracy: 10, speed: 0, altitude: 0 }, phone.runtime.state.location);
    const loc = Object.assign({}, base);
    const positionNoise = Number(cfg.gps.positionNoise) || 0;
    if (positionNoise > 0) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = positionNoise * (0.1 + 0.9 * Math.random());
      const cosLat = Math.max(0.01, Math.cos(base.latitude * Math.PI / 180));
      loc.latitude = base.latitude + (Math.cos(angle) * magnitude) / 111320;
      loc.longitude = base.longitude + (Math.sin(angle) * magnitude) / (111320 * cosLat);
    }
    const accuracyNoise = Number(cfg.gps.accuracyNoise) || 0;
    const accuracy = Number.isFinite(Number(base.accuracy)) && Number(base.accuracy) > 0 ? Number(base.accuracy) : 10;
    loc.accuracy = accuracyNoise > 0 ? Math.max(0.1, accuracy + noiseValue(accuracyNoise)) : accuracy;
    const speedNoise = Number(cfg.gps.speedNoise) || 0;
    const speed = Number.isFinite(Number(base.speed)) ? Number(base.speed) : 0;
    loc.speed = speedNoise > 0 ? Math.max(0, speed + noiseValue(speedNoise)) : speed;
    const altitudeNoise = Number(cfg.gps.altitudeNoise) || 0;
    const altitude = Number.isFinite(Number(base.altitude)) ? Number(base.altitude) : 0;
    loc.altitude = altitudeNoise > 0 ? altitude + noiseValue(altitudeNoise) : altitude;
    phone.runtime.emitLocation(loc);
  });

  arm('accelerometer', () => {
    const acc = noisyVector(phone.sensorBase.accelerometer, Number(cfg.accelerometer.noise) || 0);
    phone.accelerometer = acc;
    phone.runtime.emitAccelerometer(clone(acc));
  });

  arm('gyroscope', () => {
    const gyro = noisyVector(phone.sensorBase.gyroscope, Number(cfg.gyroscope.noise) || 0);
    phone.gyroscope = gyro;
    phone.runtime.emitGyroscope(clone(gyro));
  });
}

module.exports = {
  ROUTES,
  initialStorage,
  modalDecider,
  applyFaceBypass,
  applyOffsiteBypass,
  applyAppDefaults,
  syncApp,
  openRunPage,
  launchHome,
  startSensorPush,
};

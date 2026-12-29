const { clone } = require('./wx');

const ROUTES = { home: 'pages/index/index', run: 'pages/run/index' };

const jitter = (scale) => (Math.random() * 2 - 1) * scale;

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

function emitLocation(phone, location) {
  const handled = phone.runtime.emitLocation(location);
  if (!handled && phone.page && typeof phone.page.handleLocationChange === 'function') {
    phone.page.handleLocationChange(location);
  }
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

function startAutoPush(phone) {
  for (const timer of phone.autoPushTimers || []) clearInterval(timer);
  const cfg = phone.autoPush || {};
  const timers = [];
  if (cfg.gps) {
    timers.push(setInterval(() => {
      phone.syncRunning();
      if (!phone.signals.gps) return;
      if (!phone.running || phone.runtime.locationHandlers.length === 0) return;
      const now = Date.now();
      if (now - phone.lastGpsEmitAt < cfg.gpsInterval) return;
      phone.lastGpsEmitAt = now;
      phone.runtime.emitLocation(phone.runtime.state.location);
    }, cfg.gpsInterval));
  }
  if (cfg.sensors) {
    const scale = Number.isFinite(cfg.jitter) ? cfg.jitter : 1;
    timers.push(setInterval(() => {
      phone.syncRunning();
      if (!phone.signals.sensors) return;
      if (!phone.running) return;
      const now = Date.now();
      if (now - phone.lastSensorEmitAt < cfg.sensorInterval) return;
      phone.lastSensorEmitAt = now;
      const accBase = phone.sensorBase.accelerometer;
      const gyroBase = phone.sensorBase.gyroscope;
      const acc = {
        x: accBase.x + jitter(0.08 * scale),
        y: accBase.y + jitter(0.08 * scale),
        z: accBase.z + jitter(0.12 * scale),
      };
      const gyro = {
        x: gyroBase.x + jitter(0.02 * scale),
        y: gyroBase.y + jitter(0.02 * scale),
        z: gyroBase.z + jitter(0.02 * scale),
      };
      phone.accelerometer = acc;
      phone.gyroscope = gyro;
      phone.runtime.emitAccelerometer(clone(acc));
      phone.runtime.emitGyroscope(clone(gyro));
    }, cfg.sensorInterval));
  }
  for (const timer of timers) if (timer.unref) timer.unref();
  phone.autoPushTimers = timers;
}

module.exports = {
  ROUTES,
  initialStorage,
  modalDecider,
  applyFaceBypass,
  applyOffsiteBypass,
  applyAppDefaults,
  syncApp,
  emitLocation,
  openRunPage,
  launchHome,
  startAutoPush,
};

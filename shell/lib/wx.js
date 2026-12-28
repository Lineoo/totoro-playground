const DEFAULT_BASE = 'https://wxxcx.xtotoro.com';
const PERIODIC = ['/getRunPointList', '/getRunPointListAbnormal', '/getCameraPolling'];
const CAMERA_PATH = 'wxfile://tmp/camera.jpg';

function clone(value) {
  if (value === undefined) return undefined;
  try { return structuredClone(value); } catch (e) { return value; }
}

function shortUrl(url) {
  try {
    const u = new URL(url);
    return u.pathname + (u.search || '');
  } catch (e) {
    return url;
  }
}

function isPeriodic(url) {
  return PERIODIC.some((p) => String(url).includes(p));
}

function createAudioContext(kind) {
  const ctx = {
    kind,
    src: '',
    title: '',
    epname: '',
    singer: '',
    paused: true,
    _onEnded: null,
    _onError: null,
    play() { this.paused = false; },
    pause() { this.paused = true; },
    stop() { this.paused = true; },
    seek() {},
    destroy() {},
    onEnded(cb) { this._onEnded = cb; },
    offEnded() { this._onEnded = null; },
    onError(cb) { this._onError = cb; },
    offError() { this._onError = null; },
    onPlay() {},
    onStop() {},
    onPause() {},
    onCanplay() {},
    onTimeUpdate() {},
  };
  return ctx;
}

function createWx(options) {
  const opt = options || {};
  const storage = new Map(Object.entries(opt.storage || {}));
  const logger = opt.logger || console;
  const verbose = !!opt.verbose;
  const baseUrl = (opt.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
  const requests = [];
  const locationHandlers = [];
  const locationErrorHandlers = [];
  const accelHandlers = [];
  const gyroHandlers = [];
  const state = {
    location: opt.initialLocation || { latitude: 0, longitude: 0, accuracy: 10 },
    camera: null,
    pending: 0,
    loginTried: false,
    lastRedirect: null,
    lastModal: null,
    bgAudio: null,
  };

  function log(...args) {
    if (logger && typeof logger.info === 'function') logger.info(...args);
  }
  function debug(...args) {
    if (verbose && logger && typeof logger.debug === 'function') logger.debug(...args);
  }

  function callbackResult(opts, result) {
    return new Promise((resolve) => {
      setImmediate(() => {
        try { if (typeof opts.success === 'function') opts.success(result); } catch (e) { logger.error && logger.error('[callback]', e); }
        try { if (typeof opts.complete === 'function') opts.complete(result); } catch (e) { logger.error && logger.error('[complete]', e); }
        resolve(result);
      });
    });
  }

  const wx = {
    getStorageSync(key) {
      return storage.has(key) ? clone(storage.get(key)) : '';
    },
    setStorageSync(key, value) {
      storage.set(key, clone(value));
    },
    removeStorageSync(key) {
      storage.delete(key);
    },
    getStorageInfoSync() {
      return { keys: Array.from(storage.keys()), currentSize: 0, limitSize: 10240 };
    },
    setStorage(opts) {
      const o = opts || {};
      setImmediate(() => {
        storage.set(o.key, clone(o.data));
        if (typeof o.success === 'function') o.success({ errMsg: 'setStorage:ok' });
        if (typeof o.complete === 'function') o.complete({ errMsg: 'setStorage:ok' });
      });
    },
    getStorage(opts) {
      const o = opts || {};
      setImmediate(() => {
        if (storage.has(o.key)) {
          if (typeof o.success === 'function') o.success({ data: clone(storage.get(o.key)), errMsg: 'getStorage:ok' });
          if (typeof o.complete === 'function') o.complete({ data: clone(storage.get(o.key)), errMsg: 'getStorage:ok' });
        } else if (typeof o.fail === 'function') {
          o.fail({ errMsg: 'getStorage:fail data not found' });
        }
      });
    },

    request(opts) {
      const o = opts || {};
      const url = String(o.url || '');
      const method = String(o.method || 'GET').toUpperCase();
      const headers = Object.assign({
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.50.2701(0x2800323B) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64',
        Referer: 'https://servicewechat.com/wx8e8598deed63f9b1/75/page-frame.html',
      }, o.header || {});
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Number(o.timeout) || 15000);
      const body = (method === 'GET' || method === 'HEAD')
        ? undefined
        : (o.data === undefined ? undefined : (typeof o.data === 'string' ? o.data : JSON.stringify(o.data)));
      const info = { url, method, at: Date.now() };
      state.pending++;
      const quiet = isPeriodic(url) && !verbose;
      if (!quiet) log(`[net] ${method} ${shortUrl(url)}`);
      Promise.resolve()
        .then(() => fetch(url, { method, headers, body, signal: controller.signal }))
        .then(async (res) => {
          const text = await res.text();
          let data = text;
          try { data = JSON.parse(text); } catch (e) {}
          info.status = res.status;
          info.data = data;
          requests.push(info);
          if (requests.length > 500) requests.splice(0, requests.length - 500);
          if (!quiet) {
            const tag = data && (data.code !== undefined || data.status !== undefined)
              ? ` code=${data.code !== undefined ? data.code : ''} status=${data.status !== undefined ? data.status : ''}`
              : '';
            log(`[net] <- ${res.status} ${shortUrl(url)}${tag}`);
          }
          if (verbose) debug('[net:data]', shortUrl(url), JSON.stringify(data).slice(0, 800));
          clearTimeout(timer);
          try { if (typeof o.success === 'function') o.success({ statusCode: res.status, data, header: res.headers }); } catch (e) { logger.error && logger.error('[request:success]', e); }
          try { if (typeof o.complete === 'function') o.complete({ statusCode: res.status, data, header: res.headers }); } catch (e) { logger.error && logger.error('[request:complete]', e); }
          state.pending--;
        })
        .catch((err) => {
          clearTimeout(timer);
          info.error = String(err && err.message || err);
          requests.push(info);
          if (requests.length > 500) requests.splice(0, requests.length - 500);
          log(`[net] !! ${shortUrl(url)} ${info.error}`);
          if (typeof o.fail === 'function') o.fail({ errMsg: 'request:fail ' + info.error });
          if (typeof o.complete === 'function') o.complete({ errMsg: 'request:fail ' + info.error });
          state.pending--;
        });
    },

    login(opts) {
      const o = opts || {};
      if (!state.loginTried) {
        state.loginTried = true;
        log('[wx.login] 不可用：壳子只使用你传入的 token，不会自动重新登录');
      }
      setImmediate(() => {
        if (typeof o.fail === 'function') o.fail({ errMsg: 'login:fail not available in shell' });
        if (typeof o.complete === 'function') o.complete({ errMsg: 'login:fail not available in shell' });
      });
    },

    getLocation(opts) {
      const o = opts || {};
      const loc = Object.assign({ accuracy: 10, altitude: 0, speed: 0 }, state.location);
      if (!loc.accuracy || loc.accuracy <= 0) loc.accuracy = 10;
      setImmediate(() => {
        if (typeof o.success === 'function') o.success(loc);
        if (typeof o.complete === 'function') o.complete(loc);
      });
    },
    startLocationUpdateBackground(opts) {
      const o = opts || {};
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ errMsg: 'startLocationUpdateBackground:ok' });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    startLocationUpdate(opts) {
      const o = opts || {};
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ errMsg: 'startLocationUpdate:ok' });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    stopLocationUpdate(opts) {
      const o = opts || {};
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({});
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    onLocationChange(cb) { locationHandlers.push(cb); },
    offLocationChange() { locationHandlers.length = 0; },
    onLocationChangeError(cb) { locationErrorHandlers.push(cb); },
    offLocationChangeError() { locationErrorHandlers.length = 0; },

    getSetting(opts) {
      const o = opts || {};
      const authSetting = {
        'scope.userLocation': true,
        'scope.userLocationBackground': true,
        'scope.backgroundAudio': true,
        'scope.camera': true,
        'scope.record': true,
        'scope.writePhotosAlbum': true,
      };
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ authSetting });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    openSetting(opts) {
      const o = opts || {};
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ authSetting: { 'scope.userLocation': true } });
        if (typeof o.complete === 'function') o.complete({});
      });
    },

    getSystemInfoSync() {
      return {
        brand: 'Xiaomi',
        model: 'Android Device',
        pixelRatio: 2.75,
        screenWidth: 393,
        screenHeight: 873,
        windowWidth: 393,
        windowHeight: 873,
        statusBarHeight: 24,
        language: 'zh_CN',
        version: '8.0.50',
        system: 'Android 14',
        platform: 'android',
        SDKVersion: '3.6.0',
        fontSizeSetting: 16,
      };
    },
    getSystemInfo(opts) {
      const o = opts || {};
      const info = this.getSystemInfoSync();
      setImmediate(() => {
        if (typeof o.success === 'function') o.success(info);
        if (typeof o.complete === 'function') o.complete(info);
      });
    },

    createMapContext() {
      return {
        moveToLocation(opts) { const o = opts || {}; if (typeof o.success === 'function') setImmediate(() => o.success({})); },
        includePoints() {}, getCenterLocation(opts) { const o = opts || {}; if (typeof o.success === 'function') setImmediate(() => o.success(state.location)); },
        translateMarker() {}, getRegion() {},
      };
    },
    createCameraContext() {
      return {
        takePhoto(opts) {
          const o = opts || {};
          setImmediate(() => {
            if (state.camera && state.camera.base64) {
              const result = { tempImagePath: CAMERA_PATH };
              if (typeof o.success === 'function') o.success(result);
              if (typeof o.complete === 'function') o.complete(result);
              return;
            }
            if (typeof o.fail === 'function') o.fail({ errMsg: 'takePhoto:fail no camera photo' });
            if (typeof o.complete === 'function') o.complete({});
          });
        },
        startRecord() {}, stopRecord() {}, onCameraFrame() {}, offCameraFrame() {},
      };
    },
    getFileSystemManager() {
      return {
        readFile(opts) {
          const o = opts || {};
          setImmediate(() => {
            if (o.filePath === CAMERA_PATH && state.camera && state.camera.base64) {
              const data = o.encoding === 'base64'
                ? state.camera.base64
                : Buffer.from(state.camera.base64, 'base64');
              const result = { data };
              if (typeof o.success === 'function') o.success(result);
              if (typeof o.complete === 'function') o.complete(result);
              return;
            }
            if (typeof o.fail === 'function') o.fail({ errMsg: 'readFile:fail ' + (o.filePath || '') });
            if (typeof o.complete === 'function') o.complete({});
          });
        },
      };
    },
    getBackgroundAudioManager() {
      if (!state.bgAudio) state.bgAudio = createAudioContext('bg');
      return state.bgAudio;
    },
    createInnerAudioContext() { return createAudioContext('inner'); },
    setInnerAudioOption(opts) { callbackResult(opts || {}, {}); },

    startAccelerometer(opts) { callbackResult(opts || {}, { errMsg: 'startAccelerometer:ok' }); },
    stopAccelerometer(opts) { callbackResult(opts || {}, { errMsg: 'stopAccelerometer:ok' }); },
    onAccelerometerChange(cb) { accelHandlers.push(cb); },
    offAccelerometerChange() { accelHandlers.length = 0; },
    startGyroscope(opts) { callbackResult(opts || {}, { errMsg: 'startGyroscope:ok' }); },
    stopGyroscope(opts) { callbackResult(opts || {}, { errMsg: 'stopGyroscope:ok' }); },
    onGyroscopeChange(cb) { gyroHandlers.push(cb); },
    offGyroscopeChange() { gyroHandlers.length = 0; },

    getScreenBrightness(opts) {
      const o = opts || {};
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ value: 100 });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    setScreenBrightness(opts) { callbackResult(opts || {}, {}); },
    setKeepScreenOn(opts) { callbackResult(opts || {}, {}); },
    vibrateShort(opts) { callbackResult(opts || {}, {}); },
    vibrateLong(opts) { callbackResult(opts || {}, {}); },

    showLoading(opts) { debug('[loading]', (opts || {}).title || ''); },
    hideLoading() {},
    showToast(opts) {
      const o = opts || {};
      debug('[toast]', o.title || '');
    },
    showModal(opts) {
      const o = opts || {};
      log(`[modal] ${o.title || ''}${o.content ? ' - ' + String(o.content).replace(/\s+/g, ' ') : ''}`);
      state.lastModal = { title: o.title || '', content: o.content || '', confirmText: o.confirmText || '', cancelText: o.cancelText || '' };
      const decision = typeof opt.modalDecider === 'function' ? opt.modalDecider(o) : { confirm: true, cancel: false };
      return callbackResult(o, decision);
    },
    showTabBar(opts) { callbackResult(opts || {}, {}); },
    hideTabBar(opts) { callbackResult(opts || {}, {}); },
    navigateTo(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] navigateTo ${o.url || ''}`);
      return callbackResult(o, {});
    },
    redirectTo(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] redirectTo ${o.url || ''}`);
      return callbackResult(o, {});
    },
    switchTab(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] switchTab ${o.url || ''}`);
      return callbackResult(o, {});
    },
    reLaunch(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] reLaunch ${o.url || ''}`);
      return callbackResult(o, {});
    },
    showShareMenu() {},
    setNavigationBarTitle() {},
    setNavigationBarColor() {},
  };

  function emitLocation(loc) {
    state.location = Object.assign({ accuracy: 10 }, loc);
    const handlers = locationHandlers.slice();
    if (handlers.length === 0) return false;
    for (const cb of handlers) {
      try { cb(state.location); } catch (e) { logger.error && logger.error('[location handler]', e); }
    }
    return true;
  }

  function emitAccelerometer(data) { for (const cb of accelHandlers.slice()) cb(data); }
  function emitGyroscope(data) { for (const cb of gyroHandlers.slice()) cb(data); }
  function setCamera(photo) { state.camera = photo && photo.base64 ? { base64: String(photo.base64) } : null; }

  function pending() { return state.pending; }

  return { wx, storage, state, requests, emitLocation, emitAccelerometer, emitGyroscope, setCamera, pending, baseUrl, locationHandlers };
}

module.exports = { createWx, DEFAULT_BASE, clone, CAMERA_PATH };

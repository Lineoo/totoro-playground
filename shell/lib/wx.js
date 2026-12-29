const http = require('http');
const https = require('https');
const zlib = require('zlib');

const DEFAULT_BASE = 'https://wxxcx.xtotoro.com';
const DEFAULT_LOCATION = { latitude: 32, longitude: 118, accuracy: 10, speed: 0, altitude: 0 };
const PERIODIC = ['/getRunPointList', '/getRunPointListAbnormal', '/getCameraPolling'];
const CAMERA_PATH = 'wxfile://tmp/camera.jpg';
const PLACEHOLDER_PATH = 'wxfile://tmp/placeholder.svg';
const PLACEHOLDER_FILE = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240"><rect width="320" height="240" fill="#d9e3ea"/><circle cx="160" cy="110" r="52" fill="#7b9ab3"/><rect x="70" y="190" width="180" height="18" rx="9" fill="#9db4c6"/></svg>';
const REFERER = 'https://servicewechat.com/wx8e8598deed63f9b1/75/page-frame.html';
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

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

function mergeHeaders(base, extra) {
  const out = {};
  const names = new Map();
  for (const [key, value] of Object.entries(base)) {
    out[key] = value;
    names.set(key.toLowerCase(), key);
  }
  for (const [key, value] of Object.entries(extra || {})) {
    const prev = names.get(key.toLowerCase());
    if (prev && prev !== key) delete out[prev];
    out[key] = value;
    names.set(key.toLowerCase(), key);
  }
  return out;
}

function wechatBaseHeaders(url, userAgent, extra) {
  const target = new URL(url);
  const base = {
    'Accept-Encoding': 'gzip,compress,br,deflate',
    Charset: 'utf-8',
    'Content-Type': 'application/json',
    'User-Agent': userAgent || '',
  };
  if (target.protocol === 'https:') base.Referer = REFERER;
  return mergeHeaders(base, extra);
}

function decodeBody(buffer, encoding) {
  const enc = String(encoding || '').split(',')[0].trim().toLowerCase();
  if (!buffer.length || !enc || enc === 'identity') return Promise.resolve(buffer);
  const done = (resolve, reject) => (err, data) => err ? reject(err) : resolve(data);
  if (enc === 'gzip' || enc === 'x-gzip') return new Promise((resolve, reject) => zlib.gunzip(buffer, done(resolve, reject)));
  if (enc === 'br') return new Promise((resolve, reject) => zlib.brotliDecompress(buffer, done(resolve, reject)));
  if (enc === 'deflate') {
    return new Promise((resolve, reject) => zlib.inflate(buffer, (err, data) => {
      if (!err) return resolve(data);
      zlib.inflateRaw(buffer, done(resolve, reject));
    }));
  }
  return Promise.resolve(buffer);
}

function rawRequest(url, options, depth = 0) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch (e) { return reject(e); }
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.request(target, {
      method: options.method,
      headers: options.headers,
      signal: options.signal,
    }, (res) => {
      const location = res.headers.location;
      if (REDIRECT_STATUS.has(res.statusCode) && location && depth < 10) {
        res.resume();
        const next = new URL(location, target).href;
        const dropBody = res.statusCode === 303 ||
          ((res.statusCode === 301 || res.statusCode === 302) && options.method === 'POST');
        const headers = Object.assign({}, options.headers);
        if (dropBody) delete headers['Content-Length'];
        return rawRequest(next, {
          method: dropBody ? 'GET' : options.method,
          headers,
          body: dropBody ? undefined : options.body,
          signal: options.signal,
        }, depth + 1).then(resolve, reject);
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        decodeBody(Buffer.concat(chunks), res.headers['content-encoding'])
          .then((body) => resolve({ statusCode: res.statusCode, headers: res.headers, body }), reject);
      });
    });
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

async function wechatRequest(url, options) {
  const o = options || {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeout || 15000);
  try {
    const body = o.body;
    const headers = wechatBaseHeaders(url, o.userAgent, o.headers);
    if (body !== undefined) headers['Content-Length'] = Buffer.byteLength(body);
    return await rawRequest(url, { method: o.method || 'GET', headers, body, signal: controller.signal });
  } finally {
    clearTimeout(timer);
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
  const platform = opt.platform || {};
  const storage = new Map(Object.entries(opt.storage || {}));
  const logger = opt.logger || console;
  const verbose = !!opt.verbose;
  const baseUrl = (opt.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
  const device = opt.device || {};
  const userAgent = typeof opt.userAgent === 'function' ? opt.userAgent : () => '';
  const signals = typeof opt.signals === 'function' ? opt.signals : () => ({ gps: true, sensors: true });
  const requests = [];
  const events = [];
  const locationHandlers = [];
  const locationErrorHandlers = [];
  const accelHandlers = [];
  const gyroHandlers = [];
  const state = {
    location: opt.initialLocation || clone(DEFAULT_LOCATION),
    camera: null,
    pending: 0,
    loginTried: false,
    lastRedirect: null,
    lastModal: null,
    bgAudio: null,
    clipboard: '',
    scan: '',
  };

  function log(...args) {
    if (logger && typeof logger.info === 'function') logger.info(...args);
  }
  function debug(...args) {
    if (verbose && logger && typeof logger.debug === 'function') logger.debug(...args);
  }
  function record(type, label, detail) {
    events.push({ at: Date.now(), type, label, detail: detail === undefined ? '' : String(detail) });
    if (events.length > 500) events.splice(0, events.length - 500);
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
        .then(() => {
          const headers = wechatBaseHeaders(url, userAgent(), o.header);
          if (body !== undefined) headers['Content-Length'] = Buffer.byteLength(body);
          return rawRequest(url, { method, headers, body, signal: controller.signal });
        })
        .then(async (res) => {
          const text = res.body.toString('utf8');
          let data = text;
          try { data = JSON.parse(text); } catch (e) {}
          info.status = res.statusCode;
          info.data = data;
          requests.push(info);
          if (requests.length > 500) requests.splice(0, requests.length - 500);
          if (!quiet) {
            const tag = data && (data.code !== undefined || data.status !== undefined)
              ? ` code=${data.code !== undefined ? data.code : ''} status=${data.status !== undefined ? data.status : ''}`
              : '';
            log(`[net] <- ${res.statusCode} ${shortUrl(url)}${tag}`);
          }
          if (verbose) debug('[net:data]', shortUrl(url), JSON.stringify(data).slice(0, 800));
          clearTimeout(timer);
          try { if (typeof o.success === 'function') o.success({ statusCode: res.statusCode, data, header: res.headers }); } catch (e) { logger.error && logger.error('[request:success]', e); }
          try { if (typeof o.complete === 'function') o.complete({ statusCode: res.statusCode, data, header: res.headers }); } catch (e) { logger.error && logger.error('[request:complete]', e); }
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
      record('gps', '读取 GPS', `${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)}`);
      setImmediate(() => {
        if (typeof o.success === 'function') o.success(loc);
        if (typeof o.complete === 'function') o.complete(loc);
      });
    },
    startLocationUpdateBackground(opts) {
      const o = opts || {};
      record('gps', '开始后台连续定位', '');
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ errMsg: 'startLocationUpdateBackground:ok' });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    startLocationUpdate(opts) {
      const o = opts || {};
      record('gps', '开始连续定位', '');
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ errMsg: 'startLocationUpdate:ok' });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    stopLocationUpdate(opts) {
      const o = opts || {};
      record('gps', '停止连续定位', '');
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({});
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    onLocationChange(cb) { record('gps', '监听 GPS', ''); locationHandlers.push(cb); },
    offLocationChange() { record('gps', '取消监听 GPS', ''); locationHandlers.length = 0; },
    onLocationChangeError(cb) { record('gps', '监听定位错误', ''); locationErrorHandlers.push(cb); },
    offLocationChangeError() { record('gps', '取消监听定位错误', ''); locationErrorHandlers.length = 0; },

    getSetting(opts) {
      const o = opts || {};
      record('device', '读取权限设置', '');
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
      record('device', '打开权限设置', '');
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ authSetting: { 'scope.userLocation': true } });
        if (typeof o.complete === 'function') o.complete({});
      });
    },

    getSystemInfoSync() {
      record('device', '读取设备信息', '');
      return {
        brand: device.brand,
        model: device.model,
        pixelRatio: 2.75,
        screenWidth: 393,
        screenHeight: 873,
        windowWidth: 393,
        windowHeight: 873,
        statusBarHeight: 24,
        language: device.language,
        version: device.wechatVersion,
        system: device.system,
        platform: device.platform,
        SDKVersion: '3.6.0',
        fontSizeSetting: 16,
      };
    },
    getSystemSetting() {
      record('device', '读取系统开关', '');
      return {
        bluetoothEnabled: false,
        locationEnabled: !!signals().gps,
        wifiEnabled: true,
        deviceOrientation: 'portrait',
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

    createMapContext(id) {
      if (typeof platform.createMapContext === 'function') return platform.createMapContext(id);
      return {
        moveToLocation(opts) { const o = opts || {}; if (typeof o.success === 'function') setImmediate(() => o.success({})); },
        includePoints() {}, getCenterLocation(opts) { const o = opts || {}; if (typeof o.success === 'function') setImmediate(() => o.success(state.location)); },
        translateMarker() {}, getRegion() {},
      };
    },
    createVideoContext(id) {
      const video = {
        play() { record('device', '播放视频', id || ''); },
        pause() { record('device', '暂停视频', id || ''); },
        stop() { record('device', '停止视频', id || ''); },
        seek(seconds) { record('device', '跳转视频', `${id || ''} ${seconds}`); },
        playbackRate(rate) { record('device', '视频倍速', rate); },
        requestFullScreen() {},
        exitFullScreen() {},
        showStatusBar() {},
        hideStatusBar() {},
      };
      return video;
    },
    createIntersectionObserver() {
      const observer = {
        relativeToViewport() { return observer; },
        relativeTo() { return observer; },
        observe() {},
        disconnect() {},
      };
      return observer;
    },
    createCameraContext() {
      return {
        takePhoto(opts) {
          const o = opts || {};
          record('camera', '拍照', state.camera && state.camera.base64 ? '有照片' : '无照片');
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
        readFileSync(filePath, encoding) {
          const file = readFile(filePath, encoding);
          if (file === null) throw new Error('readFileSync:fail ' + (filePath || ''));
          return file;
        },
        readFile(opts) {
          const o = opts || {};
          if (o.filePath === CAMERA_PATH) record('camera', '读取照片文件', o.encoding === 'base64' ? 'base64' : 'binary');
          setImmediate(() => {
            const data = readFile(o.filePath, o.encoding);
            if (data !== null) {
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
    chooseMedia(opts) {
      const o = opts || {};
      const filePath = state.camera && state.camera.base64 ? CAMERA_PATH : PLACEHOLDER_PATH;
      record('device', '选择图片', filePath);
      setImmediate(() => {
        const file = { tempFilePath: filePath, thumbTempFilePath: filePath, size: fileSize(state, filePath), fileType: 'image', width: 320, height: 240, duration: 0 };
        const result = { type: 'image', tempFiles: [file] };
        if (typeof o.success === 'function') o.success(result);
        if (typeof o.complete === 'function') o.complete(result);
      });
    },
    chooseImage(opts) {
      const o = opts || {};
      const filePath = state.camera && state.camera.base64 ? CAMERA_PATH : PLACEHOLDER_PATH;
      record('device', '选择图片', filePath);
      setImmediate(() => {
        const result = { tempFilePaths: [filePath], tempFiles: [{ path: filePath, size: fileSize(state, filePath) }] };
        if (typeof o.success === 'function') o.success(result);
        if (typeof o.complete === 'function') o.complete(result);
      });
    },
    uploadFile(opts) {
      const o = opts || {};
      record('device', '上传文件', o.filePath || '');
      setImmediate(() => {
        const result = { statusCode: 200, data: JSON.stringify({ status: '00', code: 0, body: [{ url: '/mock-upload.svg' }] }), header: {} };
        if (typeof o.success === 'function') o.success(result);
        if (typeof o.complete === 'function') o.complete(result);
      });
    },
    getFileInfo(opts) {
      const o = opts || {};
      const size = fileSize(state, o.filePath);
      setImmediate(() => {
        const result = { size, digest: '', errMsg: 'getFileInfo:ok' };
        if (typeof o.success === 'function') o.success(result);
        if (typeof o.complete === 'function') o.complete(result);
      });
    },
    getClipboardData(opts) {
      const o = opts || {};
      record('device', '读取剪贴板', '');
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ data: state.clipboard });
        if (typeof o.complete === 'function') o.complete({ data: state.clipboard });
      });
    },
    setClipboardData(opts) {
      const o = opts || {};
      state.clipboard = o.data === undefined || o.data === null ? '' : String(o.data);
      record('device', '写入剪贴板', state.clipboard.length);
      callbackResult(o, { errMsg: 'setClipboardData:ok' });
    },
    scanCode(opts) {
      const o = opts || {};
      record('device', '扫码', state.scan);
      setImmediate(() => {
        if (!state.scan) {
          if (typeof o.fail === 'function') o.fail({ errMsg: 'scanCode:fail no scan result' });
          if (typeof o.complete === 'function') o.complete({});
          return;
        }
        const result = { result: state.scan, scanType: 'QR_CODE', charSet: 'utf-8', path: '' };
        if (typeof o.success === 'function') o.success(result);
        if (typeof o.complete === 'function') o.complete(result);
      });
    },
    previewImage(opts) {
      callbackResult(opts || {}, { errMsg: 'previewImage:ok' });
    },
    base64ToArrayBuffer(base64) {
      const buf = Buffer.from(String(base64 || ''), 'base64');
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    arrayBufferToBase64(buffer) {
      return Buffer.from(buffer || []).toString('base64');
    },
    getBackgroundAudioManager() {
      if (!state.bgAudio) state.bgAudio = createAudioContext('bg');
      return state.bgAudio;
    },
    createInnerAudioContext() { return createAudioContext('inner'); },
    setInnerAudioOption(opts) { callbackResult(opts || {}, {}); },

    startAccelerometer(opts) { record('sensor', '开启加速度计', ''); callbackResult(opts || {}, { errMsg: 'startAccelerometer:ok' }); },
    stopAccelerometer(opts) { record('sensor', '关闭加速度计', ''); callbackResult(opts || {}, { errMsg: 'stopAccelerometer:ok' }); },
    onAccelerometerChange(cb) { record('sensor', '监听加速度计', ''); accelHandlers.push(cb); },
    offAccelerometerChange() { record('sensor', '取消监听加速度计', ''); accelHandlers.length = 0; },
    startGyroscope(opts) { record('sensor', '开启陀螺仪', ''); callbackResult(opts || {}, { errMsg: 'startGyroscope:ok' }); },
    stopGyroscope(opts) { record('sensor', '关闭陀螺仪', ''); callbackResult(opts || {}, { errMsg: 'stopGyroscope:ok' }); },
    onGyroscopeChange(cb) { record('sensor', '监听陀螺仪', ''); gyroHandlers.push(cb); },
    offGyroscopeChange() { record('sensor', '取消监听陀螺仪', ''); gyroHandlers.length = 0; },

    getScreenBrightness(opts) {
      const o = opts || {};
      record('device', '读取屏幕亮度', '');
      setImmediate(() => {
        if (typeof o.success === 'function') o.success({ value: 100 });
        if (typeof o.complete === 'function') o.complete({});
      });
    },
    setScreenBrightness(opts) {
      record('device', '设置屏幕亮度', (opts || {}).value === undefined ? '' : (opts || {}).value);
      callbackResult(opts || {}, {});
    },
    setKeepScreenOn(opts) {
      record('device', '保持屏幕常亮', (opts || {}).keepScreenOn ? '开' : '关');
      callbackResult(opts || {}, {});
    },
    vibrateShort(opts) { record('device', '短振动', ''); callbackResult(opts || {}, {}); },
    vibrateLong(opts) { record('device', '长振动', ''); callbackResult(opts || {}, {}); },

    showLoading(opts) {
      const o = opts || {};
      record('prompt', '加载提示', o.title || '');
      debug('[loading]', o.title || '');
      if (typeof platform.showLoading === 'function') platform.showLoading(o);
      return callbackResult(o, {});
    },
    hideLoading(opts) {
      if (typeof platform.hideLoading === 'function') platform.hideLoading(opts || {});
      return callbackResult(opts || {}, {});
    },
    showToast(opts) {
      const o = opts || {};
      record('prompt', '轻提示', o.title || '');
      debug('[toast]', o.title || '');
      if (typeof platform.showToast === 'function') platform.showToast(o);
      return callbackResult(o, {});
    },
    showModal(opts) {
      const o = opts || {};
      record('prompt', '弹窗提示', [o.title, o.content].filter(Boolean).join(' - ').replace(/\s+/g, ' '));
      log(`[modal] ${o.title || ''}${o.content ? ' - ' + String(o.content).replace(/\s+/g, ' ') : ''}`);
      state.lastModal = { title: o.title || '', content: o.content || '', confirmText: o.confirmText || '', cancelText: o.cancelText || '' };
      if (typeof platform.showModal === 'function') return platform.showModal(o);
      const decision = typeof opt.modalDecider === 'function' ? opt.modalDecider(o) : { confirm: true, cancel: false };
      return callbackResult(o, decision);
    },
    showTabBar(opts) {
      if (typeof platform.showTabBar === 'function') platform.showTabBar(opts || {});
      return callbackResult(opts || {}, {});
    },
    hideTabBar(opts) {
      if (typeof platform.hideTabBar === 'function') platform.hideTabBar(opts || {});
      return callbackResult(opts || {}, {});
    },
    navigateTo(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] navigateTo ${o.url || ''}`);
      return navigate('navigateTo', o);
    },
    redirectTo(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] redirectTo ${o.url || ''}`);
      return navigate('redirectTo', o);
    },
    switchTab(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] switchTab ${o.url || ''}`);
      return navigate('switchTab', o);
    },
    reLaunch(opts) {
      const o = opts || {};
      state.lastRedirect = o.url;
      log(`[nav] reLaunch ${o.url || ''}`);
      return navigate('reLaunch', o);
    },
    navigateBack(opts) {
      const o = opts || {};
      log(`[nav] navigateBack ${o.delta || 1}`);
      return navigate('navigateBack', o);
    },
    showShareMenu() {},
    setNavigationBarTitle(opts) {
      const o = opts || {};
      if (typeof platform.setNavigationBarTitle === 'function') platform.setNavigationBarTitle(o);
      return callbackResult(o, {});
    },
    setNavigationBarColor(opts) {
      const o = opts || {};
      if (typeof platform.setNavigationBarColor === 'function') platform.setNavigationBarColor(o);
      return callbackResult(o, {});
    },
    stopPullDownRefresh(opts) {
      if (typeof platform.stopPullDownRefresh === 'function') platform.stopPullDownRefresh(opts || {});
      return callbackResult(opts || {}, {});
    },
    nextTick(cb) {
      if (typeof cb === 'function') setImmediate(cb);
    },
    canIUse() { return true; },
    getUpdateManager() {
      const handlers = {};
      return {
        onCheckForUpdate(cb) { handlers.check = cb; if (typeof cb === 'function') setImmediate(() => cb({ hasUpdate: false })); },
        onUpdateReady(cb) { handlers.ready = cb; },
        onUpdateFailed(cb) { handlers.failed = cb; },
        applyUpdate() {},
      };
    },
    getUserProfile() {
      return Promise.resolve({ userInfo: { nickName: '模拟用户', avatarUrl: '' }, errMsg: 'getUserProfile:ok' });
    },
    requestSubscribeMessage(opts) {
      const o = opts || {};
      const result = {};
      for (const id of o.tmplIds || []) result[id] = 'accept';
      return callbackResult(o, result);
    },
    clearStorage(opts) {
      const o = opts || {};
      storage.clear();
      record('storage', '清空本地存储', '');
      return callbackResult(o, {});
    },
    getStorageInfo(opts) {
      const o = opts || {};
      const info = { keys: Array.from(storage.keys()), currentSize: 0, limitSize: 10240 };
      return callbackResult(o, info);
    },
    createSelectorQuery() {
      if (typeof platform.createSelectorQuery === 'function') return platform.createSelectorQuery();
      const q = {
        in() { return q; }, select() { return q; }, selectAll() { return q; }, selectViewport() { return q; },
        boundingClientRect(cb) { this._cb = cb; return q; }, scrollOffset(cb) { this._cb = cb; return q; },
        fields(opts, cb) { this._cb = cb; return q; },
        exec(cb) { if (typeof cb === 'function') setImmediate(() => cb(this._cb ? this._cb() : [])); return q; },
      };
      return q;
    },
    createAnimation() {
      const a = { export() { return {}; } };
      for (const m of ['opacity', 'scale', 'translate', 'rotate', 'width', 'height', 'top', 'left', 'right', 'bottom', 'backgroundColor', 'color']) {
        a[m] = () => a;
      }
      a.step = () => a;
      return a;
    },
    createCanvasContext() {
      const ctx = {};
      for (const m of ['fillRect', 'clearRect', 'beginPath', 'arc', 'fill', 'stroke', 'moveTo', 'lineTo', 'closePath', 'setFillStyle', 'setStrokeStyle', 'setLineWidth', 'draw', 'setFontSize', 'fillText', 'save', 'restore', 'translate', 'scale']) ctx[m] = () => {};
      return ctx;
    },
    pageScrollTo(opts) {
      if (typeof platform.pageScrollTo === 'function') platform.pageScrollTo(opts || {});
      return callbackResult(opts || {}, {});
    },
  };

  function navigate(method, o) {
    if (typeof platform.navigate !== 'function') return callbackResult(o, {});
    const promise = new Promise((resolve, reject) => {
      let value;
      try {
        value = platform.navigate(method, o.url || '', o);
      } catch (e) {
        value = Promise.reject(e);
      }
      Promise.resolve(value).then(() => {
        try { if (typeof o.success === 'function') o.success({ errMsg: method + ':ok' }); } catch (e) {}
        try { if (typeof o.complete === 'function') o.complete({ errMsg: method + ':ok' }); } catch (e) {}
        resolve({ errMsg: method + ':ok' });
      }, (e) => {
        const err = { errMsg: method + ':fail ' + (e && e.message || e), message: e && e.message || String(e) };
        try { if (typeof o.fail === 'function') o.fail(err); } catch (e2) {}
        try { if (typeof o.complete === 'function') o.complete(err); } catch (e2) {}
        reject(err);
      });
    });
    promise.catch(() => {});
    return promise;
  }

  function emitLocation(loc) {
    state.location = Object.assign({ accuracy: 10 }, loc);
    const handlers = locationHandlers.slice();
    if (handlers.length === 0) return false;
    record('gps', '收到 GPS 位置', `${state.location.latitude.toFixed(6)}, ${state.location.longitude.toFixed(6)}`);
    for (const cb of handlers) {
      try { cb(state.location); } catch (e) { logger.error && logger.error('[location handler]', e); }
    }
    return true;
  }

  function emitAccelerometer(data) {
    if (accelHandlers.length === 0) return;
    record('sensor', '收到加速度', `x=${data.x} y=${data.y} z=${data.z}`);
    for (const cb of accelHandlers.slice()) cb(data);
  }
  function emitGyroscope(data) {
    if (gyroHandlers.length === 0) return;
    record('sensor', '收到陀螺仪', `x=${data.x} y=${data.y} z=${data.z}`);
    for (const cb of gyroHandlers.slice()) cb(data);
  }
  function setCamera(photo) { state.camera = photo && photo.base64 ? { base64: String(photo.base64) } : null; }
  function setScan(result) { state.scan = String(result || ''); }
  function readFile(filePath, encoding) {
    if (filePath === CAMERA_PATH && state.camera && state.camera.base64) {
      return encoding === 'base64' ? state.camera.base64 : Buffer.from(state.camera.base64, 'base64');
    }
    if (filePath === PLACEHOLDER_PATH) {
      return encoding === 'base64' ? Buffer.from(PLACEHOLDER_FILE).toString('base64') : Buffer.from(PLACEHOLDER_FILE);
    }
    return null;
  }
  function fileSize(state, filePath) {
    if (filePath === CAMERA_PATH && state.camera && state.camera.base64) return Math.floor(state.camera.base64.length * 3 / 4);
    if (filePath === PLACEHOLDER_PATH) return Buffer.byteLength(PLACEHOLDER_FILE);
    return 0;
  }

  function pending() { return state.pending; }

  return { wx, storage, state, requests, events, emitLocation, emitAccelerometer, emitGyroscope, setCamera, setScan, pending, baseUrl, locationHandlers };
}

module.exports = { createWx, wechatRequest, DEFAULT_BASE, DEFAULT_LOCATION, clone, CAMERA_PATH };

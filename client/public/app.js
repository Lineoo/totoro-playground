const $ = (id) => document.getElementById(id);
const RUN_TYPES = { 0: '阳光跑任务', 2: '自由跑', 3: '自助耐力跑' };
const PHONE_KEY = 'totoro-playground.phone';
const GUIDE_STORE_KEY = 'totoro-playground.guides';
const UA_FIELDS = [
  ['brand', '品牌', 'Xiaomi'],
  ['model', '型号', 'Xiaomi 14'],
  ['system', '系统', 'Android 14'],
  ['platform', '平台', 'android'],
  ['buildId', 'Build', 'UKQ1.230804.001'],
  ['chromeVersion', 'Chrome 版本', '146.0.7680.178'],
  ['xweb', 'XWEB', '1460265'],
  ['mmwebSdk', 'MMWEBSDK', '20251006'],
  ['mmwebId', 'MMWEBID', ''],
  ['wechatVersion', '微信版本', '8.0.66'],
  ['wechatBuild', '微信 Build', '2980'],
  ['wechatHex', '微信 Hex', '0x28004252'],
  ['arch', '架构', 'arm64'],
  ['abi', 'ABI', 'arm64'],
  ['language', '语言', 'zh_CN'],
  ['netType', 'NetType', '4G'],
];
const DEVICE_KEYS = UA_FIELDS.map(([key]) => key);
const deviceFieldId = (key) => 'device' + key.charAt(0).toUpperCase() + key.slice(1);
const LOCATION_KEYS = ['latitude', 'longitude', 'accuracy', 'speed', 'altitude'];

let lastState = '';
let lastEvents = '';
let lastNotifications = '';
let lastRequests = '';
let lastBackend = '';
let lastBackendState = '';
let lastServices = '';
let config = {};
let loading = false;
let loadQueued = false;
const openKeys = new Set();
let grabBusy = false;
let tab = 'home';
let step = 0;
let runTab = 'simple';
let runActive = false;
let runPaused = false;
let runStopping = false;
let shellState = null;
let autoConfigTimer = null;
let autoConfigSeq = 0;
let autoConfigPending = 0;
let webConnected = true;
let shellConnected = false;
let loggedIn = false;
let shellSvc = null;
let backendSvc = null;
let mapView = null;
let mapMarker = null;
let mapResizeObserver = null;
let mapLoc = null;
let routeLayer = null;
let autoPathLine = null;
let autoPathStart = null;
let autoPathKey = '';
let autoFollowLine = null;
let autoFollowKey = '';
let snake = null;
let localRouteKey = '';
let localFollowPath = [];
let localPathVersion = 0;
let autoPathTimer = null;
let autoPathSending = false;
let autoPathDirty = false;
let autoForceTimer = null;
let guideLayer = null;
let guideLayerKey = '';
let guideDragIndex = -1;
let mapTool = 'drag';
let mapFollow = true;
let stateInstance = '';
let stateRevision = -1;
let routeLoading = false;
let routeQueued = false;
let routeData = null;
let guideStore = readGuideStore();
let activeGuideKey = '';
let activeGuideId = '';
const JOY_SPEED = 3;
const JOY_TICK = 100;
const JOY_GPS_INTERVAL = 1000;
const clampValue = (value, min, max) => Math.min(max, Math.max(min, value));
const gauss = () => {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const altitudeOffset = (distance) => 12 * (1 - Math.cos(distance / 300)) + 3 * (1 - Math.cos(distance / 85));
const simpleGait = { cadence: 0, amp: 0, phase: Math.random(), turnRate: 0, heading: null };
const joy = { x: 0, y: 0, active: false, timer: null, pos: null, lastAt: 0, gpsAt: 0, distance: 0, altitude: 0 };
let idleNoiseBusy = false;
let idleGpsAt = 0;
let mpRunActive = false;
let mpBaseline = Infinity;
let mpPrompts = [];
const mpKeys = new Set();
let notices = [];
let noticeSeq = 0;
const noticeKeys = new Set();
let noticeBaseline = Date.now();
const sensorHistory = { accelerometer: [], gyroscope: [] };
let lastSensorSampleAt = 0;
let savedPhone = null;
let savedPhoneHtml = '';
let startBusy = false;
let uaDefaults = null;

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mono = (v) => `<code>${esc(v)}</code>`;
const badge = (text, kind) => `<span class="badge ${kind || ''}">${esc(text)}</span>`;
const kv = (rows) => '<dl class="kv">' + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('') + '</dl>';

function num(id) {
  const v = $(id).value.trim();
  return v === '' ? undefined : Number(v);
}

async function api(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch (e) {
    throw Object.assign(new Error(e && e.message || '网络错误'), { web: true });
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { data = { error: text || 'HTTP ' + res.status }; }
  if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
  return data;
}

function notice(text, kind, label) {
  notices.push({
    key: String(++noticeSeq),
    at: Date.now(),
    label: label || (kind === 'err' ? '失败' : '提示'),
    detail: String(text ?? ''),
    kind: kind === 'err' ? 'error' : 'toast',
  });
  if (notices.length > 30) notices.splice(0, notices.length - 30);
  renderNotices();
}

function renderNotices() {
  const box = $('notice');
  if (!box) return;
  const now = Date.now();
  const visible = notices.filter((p) => now - p.at < 4000);
  notices = visible;
  box.hidden = visible.length === 0;
  if (!visible.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = visible.slice(-6).reverse().map((p) => `<div class="mp-msg ${p.kind}">
    <div class="mp-head">
      <span class="mp-kind">${esc(p.label)}</span>
      <span class="mp-time">${esc(fmtTime(p.at))}</span>
      <button class="mp-close" data-notice-close="${esc(p.key)}" title="关闭">×</button>
    </div>
    <div class="mp-text">${esc(p.detail)}</div>
  </div>`).join('');
}

function processTrustedNotifications(list) {
  for (const ev of list) {
    if (!ev || ev.at < noticeBaseline) continue;
    const key = `${ev.at}|${ev.type}|${ev.label}|${ev.detail}`;
    if (noticeKeys.has(key)) continue;
    noticeKeys.add(key);
    notice(ev.detail || ev.label || '通知', 'ok', ev.label || '通知');
  }
}

function renderStatus() {
  const items = [];
  if (!webConnected) items.push(['bad', 'Web UI 未连接']);
  else if (!shellConnected) items.push(['bad', 'Shell 未连接']);
  else {
    items.push([loggedIn ? 'ok' : 'bad', loggedIn ? '已登录' : '未登录']);
    if (runActive) items.push(['warn', '跑步中']);
    else if (runPaused) items.push(['warn', '跑步暂停']);
    if (autorunRunning()) items.push(['ok', '自动跑']);
    if (shellState && shellState.deviceDefault) items.push(['warn', '默认特征']);
    const push = shellState && shellState.sensorPush;
    if (push && !push.enabled) items.push(['warn', '传感器推送关闭']);
    else if (push) {
      if (!push.gps.enabled) items.push(['warn', 'GPS 推送关闭']);
      if (!push.accelerometer.enabled && !push.gyroscope.enabled) items.push(['warn', '运动传感器推送关闭']);
    }
  }
  $('statuses').innerHTML = items.map(([kind, text]) => `<span class="status-pill ${kind}">${esc(text)}</span>`).join('');
}

function fmtTime(ts) {
  if (!ts) return '--:--:--';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

function normalizeDevice(value) {
  const out = {};
  if (!value || typeof value !== 'object') return out;
  for (const key of DEVICE_KEYS) {
    const text = typeof value[key] === 'string' ? value[key].trim() : '';
    if (text) out[key] = text;
  }
  return out;
}

function parseWechatUa(text) {
  const ua = String(text || '');
  const out = {};
  if (!ua.trim()) return out;
  const paren = ua.match(/\(([^)]*)\)/);
  if (paren) {
    const parts = paren[1].split(';').map((part) => part.trim()).filter(Boolean);
    const android = parts.find((part) => /^Android\b/i.test(part));
    if (android) {
      out.system = android;
      out.platform = 'android';
    } else if (/iPhone|iPad|iPod/i.test(paren[1])) {
      const ios = paren[1].match(/(?:CPU )?(?:iPhone )?OS ([^;)]+)/i);
      out.platform = 'ios';
      if (ios) out.system = 'iOS ' + ios[1].replace(/_/g, '.');
    }
    for (const part of parts) {
      const build = part.match(/^(.+?)\s+Build\/(.+)$/i);
      if (build) {
        out.model = build[1].trim();
        out.buildId = build[2].trim();
        break;
      }
    }
    if (!out.model) {
      const index = parts.findIndex((part) => /^Android\b/i.test(part));
      if (index >= 0 && parts[index + 1] && !/^wv$/i.test(parts[index + 1]) && !/^Build\//i.test(parts[index + 1])) out.model = parts[index + 1];
    }
  }
  const put = (key, regex) => {
    const match = ua.match(regex);
    if (match && match[1]) out[key] = match[1].trim();
  };
  put('chromeVersion', /\bChrome\/([\d.]+)/);
  put('xweb', /\bXWEB\/([^\s;]+)/);
  put('mmwebSdk', /\bMMWEBSDK\/([^\s;]+)/);
  put('mmwebId', /\bMMWEBID\/([^\s;]+)/);
  const wechat = ua.match(/MicroMessenger\/([0-9.]+)\.(\d+)\((0x[0-9a-fA-F]+)\)/);
  if (wechat) {
    out.wechatVersion = wechat[1];
    out.wechatBuild = wechat[2];
    out.wechatHex = wechat[3];
  } else {
    put('wechatVersion', /MicroMessenger\/([0-9.]+)/);
  }
  put('arch', /\bWeChat\/([^\s;]+)/);
  put('abi', /\bABI\/([^\s;]+)/);
  put('language', /\bLanguage\/([^\s;]+)/);
  put('netType', /\bNetType\/([^\s;]+)/);
  if (out.model) {
    const brands = ['Xiaomi', 'Redmi', 'HONOR', 'Huawei', 'OPPO', 'vivo', 'OnePlus', 'realme', 'Samsung', 'Google', 'Meizu', 'Lenovo', 'Motorola', 'Nokia', 'Sony', 'Nothing'];
    const lower = out.model.toLowerCase();
    const hit = brands.find((brand) => lower === brand.toLowerCase() || lower.startsWith(brand.toLowerCase() + ' '));
    if (hit) out.brand = hit;
  }
  return out;
}

function fillUaFields(device, idFor) {
  for (const [key] of UA_FIELDS) {
    if (device[key] === undefined) continue;
    const el = $(idFor(key));
    if (el) el.value = device[key];
  }
}

function getUaDefaults() {
  if (!uaDefaults) {
    uaDefaults = {};
    for (const [key, , value] of UA_FIELDS) uaDefaults[key] = value;
    uaDefaults.mmwebId = String(1000 + Math.floor(Math.random() * 9000));
  }
  return uaDefaults;
}

function buildUserAgent(device) {
  const d = Object.assign({}, getUaDefaults(), device || {});
  return 'Mozilla/5.0 (Linux; ' + d.system + '; ' + d.model + ' Build/' + d.buildId + '; wv) ' +
    'AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/' + d.chromeVersion +
    ' Mobile Safari/537.36 XWEB/' + d.xweb + ' MMWEBSDK/' + d.mmwebSdk + ' MMWEBID/' + d.mmwebId +
    ' MicroMessenger/' + d.wechatVersion + '.' + d.wechatBuild + '(' + d.wechatHex + ')' +
    ' WeChat/' + d.arch + ' Weixin NetType/' + d.netType + ' Language/' + d.language + ' ABI/' + d.abi +
    ' MiniProgramEnv/android';
}

function readUaFields(idFor) {
  const device = {};
  for (const [key] of UA_FIELDS) {
    const el = $(idFor(key));
    if (!el) continue;
    const value = el.value.trim();
    if (value) device[key] = value;
  }
  return normalizeDevice(device);
}

function readUaForm() {
  return readUaFields((key) => 'ua-' + key);
}

function updateUaPreview() {
  const el = $('uaPreview');
  if (el) el.textContent = buildUserAgent(readUaFields((key) => 'ua-' + key));
}

function updateDeviceUaPreview() {
  const el = $('deviceUaPreview');
  if (el) el.textContent = buildUserAgent(readUaFields(deviceFieldId));
}

function normalizeLocation(value) {
  if (!value || typeof value !== 'object') return null;
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  const out = { latitude, longitude };
  for (const [key, fallback] of [['accuracy', 10], ['speed', 0], ['altitude', 0]]) {
    const n = Number(value[key]);
    out[key] = Number.isFinite(n) ? n : fallback;
  }
  return out;
}

function normalizeSensorPush(value) {
  if (!value || typeof value !== 'object') return null;
  const channels = ['gps', 'accelerometer', 'gyroscope'];
  if (!channels.every((key) => value[key] && typeof value[key] === 'object' && value[key].clock && typeof value[key].clock === 'object')) return null;
  return JSON.parse(JSON.stringify(value));
}

function readSavedPhone() {
  let raw = '';
  try { raw = localStorage.getItem(PHONE_KEY) || ''; } catch (e) { return null; }
  if (!raw) return null;
  let data;
  try { data = JSON.parse(raw); } catch (e) { return null; }
  if (!data || data.v !== 1) return null;
  const device = normalizeDevice(data.device);
  const location = normalizeLocation(data.location);
  const sensorPush = normalizeSensorPush(data.sensorPush);
  if (!Object.keys(device).length && !location && !sensorPush) return null;
  const savedAt = Number(data.savedAt);
  return { v: 1, savedAt: Number.isFinite(savedAt) && savedAt > 0 ? savedAt : 0, device, location, sensorPush };
}

function savePhonePart(kind, value) {
  const current = savedPhone || { device: {}, location: null, sensorPush: null };
  const next = {
    v: 1,
    savedAt: Date.now(),
    device: kind === 'device' ? normalizeDevice(value) : (current.device || {}),
    location: kind === 'location' ? normalizeLocation(value) : (current.location || null),
    sensorPush: kind === 'sensorPush' ? normalizeSensorPush(value) : (current.sensorPush || null),
  };
  if (kind === 'device' && !Object.keys(next.device).length) return;
  if (kind === 'location' && !next.location) return;
  if (kind === 'sensorPush' && !next.sensorPush) return;
  try {
    localStorage.setItem(PHONE_KEY, JSON.stringify(next));
  } catch (e) {
    notice('浏览器存储不可用，无法保存手机状态', 'err');
    return;
  }
  savedPhone = next;
  updateStartStep();
}

function renderSavedPhone() {
  const box = $('savedPhone');
  if (!box) return;
  let html;
  if (!savedPhone) {
    const defaults = getUaDefaults();
    const fields = UA_FIELDS
      .map(([key, label]) => `<label>${esc(label)}<input id="ua-${key}" type="text" value="${esc(defaults[key] || '')}" autocomplete="off"></label>`)
      .join('');
    html = `<div class="saved-head"><strong>UA 配置</strong></div>
      <label>粘贴微信 H5 UA 自动解析
        <textarea id="ua-paste" rows="3" placeholder="粘贴后自动填入下方字段，不会发送"></textarea>
      </label>
      <div class="ua-config"><div class="row2">${fields}</div></div>
      <p class="hint"><code id="uaPreview"></code></p>`;
  } else {
    const ua = buildUserAgent(savedPhone.device || {});
    const location = savedPhone.location
      ? LOCATION_KEYS.map((key) => key + '=' + savedPhone.location[key]).join(' ')
      : '';
    const savedAt = savedPhone.savedAt ? `<span class="muted saved-at">保存于 ${esc(fmtTime(savedPhone.savedAt))}</span>` : '';
    const push = savedPhone.sensorPush;
    const pushRow = (label, channel, extra) => {
      if (!channel) return `<dt>${label}</dt><dd><code>未保存</code></dd>`;
      if (!channel.enabled) return `<dt>${label}</dt><dd><code>已关闭</code></dd>`;
      const clock = channel.clock || {};
      return `<dt>${label}</dt><dd><code>时钟 ${esc(clock.mean)}±${esc(clock.noise)} ms${extra}</code></dd>`;
    };
    const pushHtml = !push
      ? '<dt>传感器推送</dt><dd><code>未保存</code></dd>'
      : !push.enabled
        ? '<dt>传感器推送</dt><dd><code>已关闭</code></dd>'
        : pushRow('GPS 推送', push.gps, ` / 位置噪声 ${esc(push.gps.positionNoise ?? 0)} m / 精度噪声 ${esc(push.gps.accuracyNoise ?? 0)} m / 速度噪声 ${esc(push.gps.speedNoise ?? 0)} m/s / 海拔噪声 ${esc(push.gps.altitudeNoise ?? 0)} m`) +
          pushRow('加速度计', push.accelerometer, ` / 噪声 ${esc(push.accelerometer.noise)}`) +
          pushRow('陀螺仪', push.gyroscope, ` / 噪声 ${esc(push.gyroscope.noise)}`);
    html = `<div class="saved-head">
        <strong>浏览器中保存的手机状态</strong>
        <button class="ghost mini" type="button" data-clear-phone>清除</button>
        ${savedAt}
      </div>
      <dl class="kv">
        <dt>设备特征</dt><dd><code>${esc(ua)}</code></dd>
        <dt>GPS 定位</dt><dd><code>${esc(location || '未保存')}</code></dd>
        ${pushHtml}
      </dl>`;
  }
  const guide = $('uaGuide');
  if (guide) guide.hidden = !!savedPhone;
  if (html === savedPhoneHtml) return;
  savedPhoneHtml = html;
  box.innerHTML = html;
  updateUaPreview();
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function exportStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function drawSensorChart(canvas, samples) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(rect.width * dpr);
  const height = Math.round(rect.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  if (!samples.length) return;

  let min = Infinity;
  let max = -Infinity;
  for (const sample of samples) {
    for (const key of ['x', 'y', 'z']) {
      const value = sample[key];
      if (Number.isFinite(value)) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return;
  if (max - min < 0.5) {
    const mid = (max + min) / 2;
    min = mid - 0.5;
    max = mid + 0.5;
  }

  const pad = 6;
  const plotW = rect.width - pad * 2;
  const plotH = rect.height - pad * 2;
  const xAt = (index) => samples.length === 1 ? pad + plotW / 2 : pad + (index / (samples.length - 1)) * plotW;
  const yAt = (value) => pad + (1 - (value - min) / (max - min)) * plotH;
  const colors = ['#d9722c', '#1f8a52', '#28669c'];

  ['x', 'y', 'z'].forEach((key, index) => {
    const points = [];
    samples.forEach((sample, i) => {
      const value = sample[key];
      if (Number.isFinite(value)) points.push([xAt(i), yAt(value)]);
    });
    if (!points.length) return;
    ctx.strokeStyle = colors[index];
    ctx.fillStyle = colors[index];
    ctx.lineWidth = 1.2;
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0][0], points[0][1], 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.stroke();
  });
}

function drawSensorCharts() {
  drawSensorChart($('gyroChart'), sensorHistory.gyroscope);
  drawSensorChart($('accChart'), sensorHistory.accelerometer);
}

function sampleSensors(state) {
  const now = Date.now();
  if (now - lastSensorSampleAt < 900) return;
  const acc = state.accelerometer;
  const gyro = state.gyroscope;
  if (!acc && !gyro) return;
  lastSensorSampleAt = now;
  const push = (kind, value) => {
    const list = sensorHistory[kind];
    list.push({ at: now, x: Number(value.x), y: Number(value.y), z: Number(value.z) });
    if (list.length > 120) list.splice(0, list.length - 120);
  };
  if (acc) push('accelerometer', acc);
  if (gyro) push('gyroscope', gyro);
  drawSensorCharts();
}

function stateHtml(s) {
  const u = s.userInfo || {};
  const who = [u.studentName, u.snCode, u.schoolName].filter(Boolean).map(esc).join(' / ') || '<span class="muted">未登录</span>';
  const r = s.run;
  const runBadges = r
    ? [
        badge(r.active ? '运行中' : (r.paused ? '已暂停' : '未运行'), r.active ? 'ok' : (r.paused ? 'warn' : 'muted')),
        r.stopping ? badge('提交中', 'warn') : '',
        r.finished ? badge('已结束', 'info') : '',
      ].join('')
    : '';
  const runRows = r ? [
    ['任务', esc(r.task || '无')],
    ['runType', esc((r.runType ?? '-') + (RUN_TYPES[r.runType] ? ' ' + RUN_TYPES[r.runType] : ''))],
    ['motion', esc(r.motion_status)],
    ['距离', mono(r.distance_data)],
    ['时间', mono(r.time_data)],
    ['速度', mono(r.speed_data)],
    ['fitDegree', esc(r.fitDegree)],
    ['scantronId', esc(r.scantronId || '无')],
    ['路线', r.routeReady ? badge(r.routeCount + ' 条', 'ok') : badge('未就绪', 'muted')],
  ] : [];
  if (r && r.paused) runRows.push(['暂停', esc(r.offsiteTitle || (r.offsitePaused ? '离场暂停' : '已暂停'))]);
  if (r && r.offsiteMessage) runRows.push(['离场', esc(r.offsiteMessage)]);
  if (r && r.offsitePaused && r.offsitePauseRemainText) runRows.push(['倒计时', mono(r.offsitePauseRemainText)]);
  const runHtml = r
    ? runBadges + kv(runRows)
    : '<p class="muted">还没加载跑步页。先设置登录态，再开始跑步。</p>';

  const subRow = (name, sub) => {
    if (!sub) return `<div class="sub"><span>${name}</span>${badge('无记录', 'muted')}</div>`;
    return `<div class="sub"><span>${name}</span>${badge(sub.ok ? '成功' : '失败', sub.ok ? 'ok' : 'bad')}` +
      `<span class="muted">HTTP ${esc(sub.http)} code=${esc(sub.code)} status=${esc(sub.status)} ${esc(sub.msg || '')}</span></div>`;
  };
  const sub = s.submission || {};

  const loc = s.location || {};
  const acc = s.accelerometer;
  const gyr = s.gyroscope;
  const cam = s.camera || {};
  const dev = s.device || {};
  const vec = (v) => v ? mono(`x=${v.x ?? '-'} y=${v.y ?? '-'} z=${v.z ?? '-'}`) : '<span class="muted">无</span>';
  const coord = (v, digits) => typeof v === 'number' ? v.toFixed(digits) : '<span class="muted">无</span>';

  return `
    <h3>登录与后端</h3>
    ${kv([
      ['baseUrl', mono(s.baseUrl)],
      ['token', s.token ? mono(s.token) : '<span class="muted">空</span>'],
      ['学生', who],
      ['存储', esc((s.storageKeys || []).join(', ') || '空')],
    ])}
    <h3>跑步</h3>
    ${runHtml}
    <h3>成绩提交</h3>
    <div class="subs">${subRow('主成绩', sub.main)}${subRow('轨迹详情', sub.detail)}</div>
    <h3>设备</h3>
    ${kv([
      ['手机', esc([dev.brand, dev.model, dev.system].filter(Boolean).join(' / ') || '无')],
      ['UA', s.userAgent ? mono(s.userAgent) : '<span class="muted">无</span>'],
      ['定位', loc.latitude !== undefined ? mono(`${coord(loc.latitude, 6)}, ${coord(loc.longitude, 6)}`) : '<span class="muted">无</span>'],
      ['定位参数', `<span class="muted">精度 ${esc(loc.accuracy ?? '-')} m / 速度 ${esc(loc.speed ?? '-')} m/s / 海拔 ${esc(loc.altitude ?? '-')}</span>`],
      ['加速度', vec(acc)],
      ['陀螺仪', vec(gyr)],
      ['摄像头', cam.ready ? badge('已就绪', 'ok') + ` <span class="muted">base64 长度 ${esc(cam.bytes)}</span>` : badge('无照片', 'muted')],
    ])}`;
}

function loginStateHtml(state) {
  const u = state.userInfo || {};
  const who = [u.studentName, u.snCode, u.schoolName].filter(Boolean).map(esc).join(' / ');
  if (!state.token && !who) return '<span class="muted">尚未登录</span>';
  return (who ? '当前登录: ' + who : '<span class="muted">已有 token，尚未获取学生信息</span>') +
    (state.baseUrl ? '<div class="muted">' + mono(state.baseUrl) + '</div>' : '');
}

function stateSignature(state) {
  if (!state) return '';
  const { instance: _instance, revision: _revision, ...rest } = state;
  return JSON.stringify(rest);
}

function syncFormsFromState(state) {
  const dev = state.device || {};
  for (const [key] of UA_FIELDS) {
    const el = $(deviceFieldId(key));
    if (el && dev[key] !== undefined) el.value = dev[key];
  }
  updateDeviceUaPreview();
  const loc = state.location || {};
  for (const [key, id] of [
    ['latitude', 'lat'],
    ['longitude', 'lng'],
    ['accuracy', 'accuracy'],
    ['speed', 'speed'],
    ['altitude', 'altitude'],
  ]) {
    const el = $(id);
    if (el && loc[key] !== undefined) el.value = loc[key];
  }
  const acc = state.accelerometer || {};
  for (const [key, id] of [['x', 'accX'], ['y', 'accY'], ['z', 'accZ']]) {
    const el = $(id);
    if (el && acc[key] !== undefined) el.value = acc[key];
  }
  const gyro = state.gyroscope || {};
  for (const [key, id] of [['x', 'gyroX'], ['y', 'gyroY'], ['z', 'gyroZ']]) {
    const el = $(id);
    if (el && gyro[key] !== undefined) el.value = gyro[key];
  }
  const push = state.sensorPush || {};
  const gps = push.gps || {};
  const accPush = push.accelerometer || {};
  const gyroPush = push.gyroscope || {};
  const gpsClock = gps.clock || {};
  const accClock = accPush.clock || {};
  const gyroClock = gyroPush.clock || {};
  for (const [value, id, prop] of [
    [push.enabled, 'sensorPushEnabled', 'checked'],
    [gps.enabled, 'sensorPushGpsEnabled', 'checked'],
    [gpsClock.mean, 'sensorPushGpsClockMean', 'value'],
    [gpsClock.noise, 'sensorPushGpsClockNoise', 'value'],
    [gps.positionNoise, 'sensorPushGpsPositionNoise', 'value'],
    [gps.accuracyNoise, 'sensorPushGpsAccuracyNoise', 'value'],
    [gps.speedNoise, 'sensorPushGpsSpeedNoise', 'value'],
    [gps.altitudeNoise, 'sensorPushGpsAltitudeNoise', 'value'],
    [accPush.enabled, 'sensorPushAccEnabled', 'checked'],
    [accClock.mean, 'sensorPushAccClockMean', 'value'],
    [accClock.noise, 'sensorPushAccClockNoise', 'value'],
    [accPush.noise, 'sensorPushAccNoise', 'value'],
    [gyroPush.enabled, 'sensorPushGyroEnabled', 'checked'],
    [gyroClock.mean, 'sensorPushGyroClockMean', 'value'],
    [gyroClock.noise, 'sensorPushGyroClockNoise', 'value'],
    [gyroPush.noise, 'sensorPushGyroNoise', 'value'],
  ]) {
    if (value === undefined) continue;
    const el = $(id);
    if (!el) continue;
    if (prop === 'checked') el.checked = !!value;
    else el.value = value;
  }
  const muteGps = $('muteGps');
  if (muteGps && gps.enabled !== undefined) muteGps.checked = !gps.enabled;
  const muteSensors = $('muteSensors');
  if (muteSensors && (accPush.enabled !== undefined || gyroPush.enabled !== undefined)) {
    muteSensors.checked = !(accPush.enabled || gyroPush.enabled);
  }
  updateSensorPushRateWarn();
  syncAutoConfig(true);
}

function updateSensorPushRateWarn() {
  const el = $('sensorPushRateWarn');
  if (!el) return;
  const low = [];
  if ($('sensorPushEnabled').checked) {
    for (const [label, prefix] of [['加速度计', 'Acc'], ['陀螺仪', 'Gyro']]) {
      if (!$('sensorPush' + prefix + 'Enabled').checked) continue;
      const mean = num('sensorPush' + prefix + 'ClockMean');
      if (!(mean > 0)) continue;
      const hz = 1000 / mean;
      if (hz < 3) low.push(`${label} ${Number(hz.toFixed(2))} Hz`);
    }
  }
  el.hidden = low.length === 0;
  el.textContent = low.length ? `运动传感器推送频率低于 3 Hz（${low.join('，')}），小程序可能将采样判定为受限，建议调高。` : '';
}

function renderState(state, applyForms) {
  if (state && state.instance !== undefined && state.revision !== undefined) {
    if (state.instance === stateInstance) {
      if (state.revision < stateRevision) return;
      if (state.revision === stateRevision) {
        if (applyForms) syncFormsFromState(state);
        return;
      }
    } else {
      stateInstance = state.instance;
      lastState = '';
    }
    stateRevision = state.revision;
  }
  webConnected = true;
  shellConnected = true;
  loggedIn = !!(state.token || state.userInfo);
  runActive = !!(state.run && state.run.active);
  runPaused = !!(state.run && state.run.paused);
  runStopping = !!(state.run && state.run.stopping);
  shellState = state;
  const inRun = runActive || runPaused || runStopping;
  if (inRun && !mpRunActive) beginMpRun();
  else if (!inRun && mpRunActive) mpRunActive = false;
  const sig = stateSignature(state);
  if (sig !== lastState) {
    lastState = sig;
    $('status').innerHTML = stateHtml(state);
    $('rawState').textContent = JSON.stringify(state, null, 2);
    $('loginState').innerHTML = loginStateHtml(state);
    const run = state.run || {};
    $('metricTime').textContent = run.time_data ?? '--';
    $('metricDistance').textContent = `${run.distance_data ?? '--'}/${run.mileage ?? '--'}`;
    $('metricPace').textContent = run.speed_data ?? '--';
    $('metricFit').textContent = run.fitDegree ?? '--';
    setMapLocation(state.location || {});
    renderAutoTrail(state.autorun);
  }
  if (applyForms) syncFormsFromState(state);
  sampleSensors(state);
  updateControls();
  updateAutoUi();
}

function receivedHtml(requests) {
  const list = requests.slice(-100).reverse();
  if (!list.length) return '<p class="muted">暂无数据</p>';
  return list.map((req) => {
    const payload = JSON.stringify({ headers: req.headers, body: req.body, response: req.response }, null, 2);
    const status = req.response ? req.response.status : '';
    const ok = status >= 200 && status < 300;
    return `<details class="req">
      <summary>
        <span class="t">${esc(fmtTime(req.at))}</span>
        <span class="m">${esc(req.method)}</span>
        <span class="st ${ok ? 'ok' : (status ? 'warn' : '')}">${esc(status === '' ? '-' : status)}</span>
        <span class="u">${esc(req.url)}</span>
      </summary>
      <pre>${esc(payload)}</pre>
    </details>`;
  }).join('');
}

const EVENT_KINDS = { gps: 'info', sensor: 'info', camera: 'warn', prompt: 'warn', route: 'info' };

function eventsHtml(events) {
  const list = events.slice(-100).reverse();
  if (!list.length) return '<p class="muted">暂无动作</p>';
  return list.map((ev) => `<div class="event">
    <span class="t">${esc(fmtTime(ev.at))}</span>
    ${badge(ev.label || ev.type, EVENT_KINDS[ev.type] || '')}
    ${ev.detail ? `<span class="detail">${esc(ev.detail)}</span>` : ''}
  </div>`).join('');
}

function outboundHtml(requests) {
  const list = requests.slice(-100).reverse();
  if (!list.length) return '<p class="muted">暂无请求</p>';
  return list.map((req) => {
    const key = `${req.at}|${req.method}|${req.url}`;
    const ok = req.status >= 200 && req.status < 300;
    const payload = JSON.stringify({
      ...(req.error ? { error: req.error } : {}),
      ...(req.status !== undefined ? { status: req.status } : {}),
      ...(req.data !== undefined ? { response: req.data } : {}),
    }, null, 2);
    return `<details class="req" data-key="${esc(key)}"${openKeys.has(key) ? ' open' : ''}>
      <summary>
        <span class="t">${esc(fmtTime(req.at))}</span>
        <span class="m">${esc(req.method)}</span>
        <span class="st ${req.error ? 'bad' : (ok ? 'ok' : 'warn')}">${esc(req.error ? 'ERR' : req.status ?? '-')}</span>
        <span class="u">${esc(req.url)}</span>
      </summary>
      <pre>${esc(payload)}</pre>
    </details>`;
  }).join('');
}

function beginMpRun() {
  mpRunActive = true;
  mpBaseline = Date.now();
  mpPrompts = [];
  mpKeys.clear();
  sensorHistory.accelerometer.length = 0;
  sensorHistory.gyroscope.length = 0;
  lastSensorSampleAt = 0;
  renderMpMessages();
  drawSensorCharts();
}

function renderMpMessages() {
  const box = $('mpMessages');
  if (!box) return;
  const now = Date.now();
  const visible = mpPrompts.filter((p) => p.modal || now - p.at < 4000);
  const show = visible.length > 0;
  box.hidden = !show;
  if (!show) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = visible.slice(-6).reverse().map((p) => `<div class="mp-msg ${p.modal ? 'modal' : 'toast'}">
    <div class="mp-head">
      <span class="mp-kind">${esc(p.label)}</span>
      <span class="mp-time">${esc(fmtTime(p.at))}</span>
      <button class="mp-close" data-mp-close="${esc(p.key)}" title="关闭">×</button>
    </div>
    <div class="mp-text">${esc(p.detail)}</div>
  </div>`).join('');
}

function processPromptEvents(events) {
  if (Number.isFinite(mpBaseline)) {
    for (const ev of events) {
      if (ev.type !== 'prompt' || ev.at < mpBaseline) continue;
      const key = `${ev.at}|${ev.label}|${ev.detail}`;
      if (mpKeys.has(key)) continue;
      mpKeys.add(key);
      mpPrompts.push({
        key,
        at: ev.at,
        label: ev.label || '提示',
        detail: ev.detail || '',
        modal: ev.label === '弹窗提示',
      });
    }
    if (mpPrompts.length > 30) mpPrompts = mpPrompts.slice(-30);
  }
  renderMpMessages();
}

function backendStateHtml(data) {
  const s = data.student || {};
  const t = data.task || {};
  const r = data.runs || {};
  const sessions = Array.isArray(r.sessions) ? r.sessions : [];
  const recent = sessions.slice(-10).reverse();
  const rows = recent.map((x) => {
    const label = x.detail ? '已完成' : x.main ? '已提交主成绩' : '已开跑';
    const kind = x.detail ? 'ok' : x.main ? 'warn' : 'muted';
    const extra = [
      x.runType !== undefined ? 'runType ' + x.runType : '',
      x.taskId || '',
      x.lineId || '',
    ].filter(Boolean).join(' / ');
    const submit = x.main
      ? ` <span class="muted">km ${esc(x.main.km)} / ${esc(x.main.usedTime)} / fit ${esc(x.main.fitDegree)}</span>`
      : '';
    const trace = x.detail ? ` <span class="muted">轨迹 ${esc(x.detail.pointCount)} 点</span>` : '';
    return `<div class="sub"><span>${esc(x.scantronId)}</span>${badge(label, kind)}` +
      `<span class="muted">${esc(extra)}</span>${submit}${trace}</div>`;
  }).join('');
  return `
    <h3>学生</h3>
    ${kv([
      ['姓名', esc(s.studentName || '无')],
      ['学号', mono(s.snCode || '')],
      ['学校', esc([s.schoolName, s.schoolCode].filter(Boolean).join(' / ') || '无')],
    ])}
    <h3>任务</h3>
    ${kv([
      ['名称', esc(t.name || '无')],
      ['id', mono(t.id || '')],
      ['里程', mono(t.mileage ?? '-') + ' <span class="muted">km</span>'],
      ['fitDegree', esc(t.fitDegree ?? '-')],
      ['路线', `${esc(t.routeName || t.routeId || '无')} <span class="muted">${esc(t.routePointCount ?? 0)} 点</span>`],
    ])}
    <h3>跑步会话</h3>
    ${kv([
      ['序号', esc(r.seq ?? 0)],
      ['会话', esc(r.total ?? 0)],
      ['主成绩', esc(r.mainSubmitted ?? 0)],
      ['轨迹详情', esc(r.detailSubmitted ?? 0)],
    ])}
    <div class="subs">${recent.length ? rows : '<p class="muted">还没有跑步会话</p>'}</div>
    ${sessions.length > recent.length ? `<p class="muted">只显示最近 ${recent.length} 个，共 ${sessions.length} 个</p>` : ''}`;
}

async function refreshBackend() {
  const url = config.backend || '';
  $('backendUrl').textContent = url;
  $('backendUrl').title = url;
  try {
    const data = await api('/api/backend/requests');
    const requests = data.inbound || [];
    $('backendCount').textContent = requests.length + ' 条';
    const sig = JSON.stringify(requests);
    if (sig !== lastBackend) {
      lastBackend = sig;
      $('backendRequests').innerHTML = receivedHtml(requests);
    }
  } catch (e) {
    lastBackend = '';
    $('backendCount').textContent = '不可用';
    $('backendRequests').innerHTML = `<p class="muted">无法连接仿真后端: ${esc(e.message)}</p>`;
  }
  try {
    const state = await api('/api/backend/state');
    const sig = JSON.stringify(state);
    if (sig !== lastBackendState) {
      lastBackendState = sig;
      $('backendStatus').innerHTML = backendStateHtml(state);
    }
  } catch (e) {
    lastBackendState = '';
    $('backendStatus').innerHTML = `<p class="muted">无法读取后端状态: ${esc(e.message)}</p>`;
  }
}

function serviceHtml(key, s) {
  const state = s.running
    ? badge(s.owned ? '运行中' : '运行中（外部）', s.owned ? 'ok' : 'info')
    : badge('未运行', 'muted');
  const detail = s.pid ? 'PID ' + s.pid : (s.local ? '本机' : '外部地址');
  return `<div class="service">
    <div class="service-head">
      <span class="service-name">${esc(key)}</span>
      ${state}
      <span class="muted">${esc(detail)}</span>
      ${mono(s.url)}
    </div>
    ${s.error ? `<p class="hint">${esc(s.error)}</p>` : ''}
    <div class="buttons">
      <button class="ghost" data-op="start" data-service="${esc(key)}"${s.running || !s.local ? ' disabled' : ''}>启动</button>
      <button class="ghost" data-op="stop" data-service="${esc(key)}"${s.owned ? '' : ' disabled'}>停止</button>
    </div>
  </div>`;
}

function renderServices(services) {
  shellSvc = services.shell || null;
  backendSvc = services.backend || null;
  updateStartStep();
  const sig = JSON.stringify(services);
  if (sig === lastServices) return;
  lastServices = sig;
  for (const key of ['shell', 'backend']) {
    const el = $('service-' + key);
    if (!el) continue;
    const s = services[key];
    el.innerHTML = s ? serviceHtml(key, s) : '<p class="muted">没有服务信息</p>';
  }
}

async function refreshServices() {
  try {
    const data = await api('/api/services');
    webConnected = true;
    renderServices(data.services || {});
    updateControls();
  } catch (e) {
    if (e && e.web) webConnected = false;
    shellSvc = null;
    backendSvc = null;
    updateStartStep();
    updateControls();
    lastServices = '';
    for (const key of ['shell', 'backend']) {
      const el = $('service-' + key);
      if (el) el.innerHTML = `<p class="muted">无法读取服务状态: ${esc(e.message)}</p>`;
    }
  }
}

async function refreshState(applyForms) {
  try {
    const state = await api('/api/shell/state');
    renderState(state, applyForms);
  } catch (e) {
    webConnected = !(e && e.web);
    shellConnected = false;
    loggedIn = false;
    runActive = false;
    runPaused = false;
    runStopping = false;
    mpRunActive = false;
    $('loginState').innerHTML = `<span class="muted">${e && e.web ? 'Web UI 未连接' : 'Shell 未连接'}</span>`;
    updateControls();
  }
}

async function refreshEvents() {
  try {
    const data = await api('/api/shell/events');
    const events = data.events || [];
    processPromptEvents(events);
    $('eventCount').textContent = events.length + ' 条';
    const sig = JSON.stringify(events);
    if (sig === lastEvents) return;
    lastEvents = sig;
    $('events').innerHTML = eventsHtml(events);
  } catch (e) {
    if (e && e.web) webConnected = false;
    lastEvents = '';
    $('eventCount').textContent = '不可用';
    $('events').innerHTML = `<p class="muted">无法读取动作记录: ${esc(e.message)}</p>`;
  }
}

async function refreshNotifications() {
  try {
    const data = await api('/api/shell/notifications');
    const notifications = data.notifications || [];
    const sig = JSON.stringify(notifications);
    if (sig === lastNotifications) return;
    lastNotifications = sig;
    processTrustedNotifications(notifications);
  } catch (e) {
    if (e && e.web) webConnected = false;
    lastNotifications = '';
  }
}

async function refreshRequests() {
  try {
    const data = await api('/api/shell/requests');
    const requests = data.outbound || [];
    $('outboundCount').textContent = requests.length + ' 条';
    const sig = JSON.stringify(requests);
    if (sig === lastRequests) return;
    lastRequests = sig;
    $('outboundRequests').innerHTML = outboundHtml(requests);
  } catch (e) {
    if (e && e.web) webConnected = false;
    lastRequests = '';
    $('outboundCount').textContent = '不可用';
    $('outboundRequests').innerHTML = `<p class="muted">无法读取出站请求: ${esc(e.message)}</p>`;
  }
}

async function load(force, applyForms) {
  if (loading) {
    if (applyForms) loadQueued = true;
    return;
  }
  if (!force && (!($('autoRefresh').checked) || document.hidden)) return;
  loading = true;
  try {
    await Promise.all([refreshState(applyForms), refreshEvents(), refreshNotifications(), refreshRequests(), refreshBackend(), refreshServices()]);
  } catch (e) {
    if (e && e.web) webConnected = false;
    updateControls();
  } finally {
    loading = false;
    if (loadQueued) {
      loadQueued = false;
      load(true, true);
    }
  }
}

function setBusy(btn, busy) {
  btn.disabled = busy;
}

async function readBase64(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取照片失败'));
    reader.readAsDataURL(file);
  });
  const comma = dataUrl.indexOf(',');
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

function tokenLoginBody(token) {
  const body = { token };
  const baseUrl = $('baseUrl').value.trim();
  const schoolCode = $('schoolCode').value.trim();
  if (baseUrl) body.baseUrl = baseUrl;
  if (schoolCode) body.schoolCode = schoolCode;
  return body;
}

async function runAction(action) {
  if (action === 'device') {
    const body = {};
    for (const [key] of UA_FIELDS) {
      const el = $(deviceFieldId(key));
      if (!el) continue;
      const value = el.value.trim();
      if (value) body[key] = value;
    }
    if (Object.keys(body).length === 0) throw new Error('至少填写一项设备信息');
    return { path: '/device', body, done: '设备信息已更新' };
  }
  if (action === 'token') {
    const token = $('token').value.trim();
    if (!token) throw new Error('token 不能为空');
    const body = tokenLoginBody(token);
    const raw = $('userInfo').value.trim();
    if (raw) {
      try { body.userInfo = JSON.parse(raw); } catch (e) { throw new Error('userInfo 不是合法 JSON'); }
    }
    return { path: '/token', body, done: '登录态已设置' };
  }
  if (action === 'location') {
    const latitude = num('lat');
    const longitude = num('lng');
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('纬度/经度必须是数字');
    const body = { latitude, longitude };
    for (const [key, id] of [['accuracy', 'accuracy'], ['speed', 'speed'], ['altitude', 'altitude']]) {
      const v = num(id);
      if (v !== undefined) body[key] = v;
    }
    return { path: '/location', body, done: '定位已注入' };
  }
  if (action === 'browserLocation') {
    if (isRunningMode()) throw new Error('跑步模式下不能修改位置');
    if (!navigator.geolocation) throw new Error('浏览器不支持地理位置');
    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, (err) => {
        const reasons = { 1: '已拒绝定位权限', 2: '无法获取位置', 3: '定位超时' };
        reject(new Error(reasons[err && err.code] || '浏览器定位失败'));
      }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
    });
    const body = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
    if (Number.isFinite(position.coords.accuracy)) body.accuracy = position.coords.accuracy;
    return { path: '/location', body, done: '已使用浏览器定位' };
  }
  if (action === 'accelerometer' || action === 'gyroscope') {
    const prefix = action === 'accelerometer' ? 'acc' : 'gyro';
    const body = { x: num(prefix + 'X'), y: num(prefix + 'Y'), z: num(prefix + 'Z') };
    if (![body.x, body.y, body.z].every(Number.isFinite)) throw new Error('x/y/z 必须是数字');
    return { path: '/' + action, body, done: action === 'accelerometer' ? '加速度已发送' : '陀螺仪已发送' };
  }
  if (action === 'camera') {
    const file = $('cameraFile').files[0];
    if (!file) throw new Error('请选择照片文件');
    return { path: '/camera', body: { base64: await readBase64(file) }, done: '照片已设置' };
  }
  if (action === 'clearCamera') return { path: '/camera', method: 'DELETE', done: '照片已清空' };
  if (action === 'sensorPush') {
    const clock = (prefix) => {
      const result = {};
      const mean = num('sensorPush' + prefix + 'ClockMean');
      const noise = num('sensorPush' + prefix + 'ClockNoise');
      if (mean !== undefined) result.mean = mean;
      if (noise !== undefined) result.noise = noise;
      return result;
    };
    const body = {
      enabled: $('sensorPushEnabled').checked,
      gps: {
        enabled: $('sensorPushGpsEnabled').checked,
        clock: clock('Gps'),
      },
      accelerometer: {
        enabled: $('sensorPushAccEnabled').checked,
        clock: clock('Acc'),
      },
      gyroscope: {
        enabled: $('sensorPushGyroEnabled').checked,
        clock: clock('Gyro'),
      },
    };
    for (const [key, id] of [
      ['positionNoise', 'sensorPushGpsPositionNoise'],
      ['accuracyNoise', 'sensorPushGpsAccuracyNoise'],
      ['speedNoise', 'sensorPushGpsSpeedNoise'],
      ['altitudeNoise', 'sensorPushGpsAltitudeNoise'],
    ]) {
      const value = num(id);
      if (value !== undefined) body.gps[key] = value;
    }
    for (const [key, id, target] of [
      ['noise', 'sensorPushAccNoise', 'accelerometer'],
      ['noise', 'sensorPushGyroNoise', 'gyroscope'],
    ]) {
      const value = num(id);
      if (value !== undefined) body[target][key] = value;
    }
    return { path: '/sensor-push', body, done: '传感器推送配置已更新' };
  }
  if (action === 'run' || action === 'startRun') {
    if (action === 'startRun' && (runActive || runPaused || runStopping)) return { step: 3 };
    const runType = Number(action === 'startRun' ? $('runMode').value : $('runType').value);
    const body = {
      runType,
      faceChecks: document.querySelector('[data-face-checks]').checked,
      offsiteGuard: $('offsiteGuard').checked,
    };
    if (action === 'startRun' && runType !== 2 && routeData && Array.isArray(routeData.routes)) {
      const selected = routeData.routes[Number(routeData.lineDefaultIndex) || 0];
      if (selected && selected.id) body.lineId = selected.id;
    }
    return { path: '/run', body, done: '跑步已开始', ...(action === 'startRun' ? { step: 3 } : {}) };
  }
  if (action === 'stopRun') {
    if (!confirm('结束跑步并提交成绩？')) return null;
    return { path: '/run/stop', done: '已结束并提交' };
  }
  if (action === 'logout') return { path: '/logout', done: '已退出登录' };
  throw new Error('未知操作: ' + action);
}

function updateControls() {
  const inRun = runActive || runPaused;
  const autoOn = autorunRunning();
  const guideReady = !!selectedGuideGroup();
  const autoToggle = $('autoToggleBtn');
  $('startRunBtn').textContent = inRun ? '继续跑步' : '开始跑步';
  $('startRunBtn').disabled = !shellConnected || !loggedIn;
  $('runStopBtn').disabled = !inRun || runStopping;
  autoToggle.textContent = autoOn ? '停止自动跑' : '开始自动跑';
  autoToggle.disabled = autoOn ? false : (!runActive || !guideReady);
  $('guideDelete').disabled = !guideReady || autoOn;
  $('autoExternalForce').disabled = !guideReady;
  $('autoInternalForce').disabled = !guideReady;
  $('loginBtn').hidden = loggedIn;
  $('loginBtn').disabled = !shellConnected || startBusy;
  $('logoutBtn').hidden = !loggedIn;
  $('logoutBtn').disabled = !shellConnected || inRun || runStopping;
  for (const id of ['token', 'baseUrl', 'schoolCode', 'userInfo']) $(id).disabled = loggedIn;
  $('grabTokenBtn').disabled = loggedIn || grabBusy || !shellConnected || startBusy;
  const simBtn = $('simLoginBtn');
  if (simBtn) {
    const startable = (s) => !!s && (s.running || s.local);
    simBtn.disabled = loggedIn || startBusy || !config.backend || !startable(shellSvc) || !startable(backendSvc);
  }
  const joyEl = $('joystick');
  if (joyEl) joyEl.classList.toggle('disabled', !inRun || autoOn);
  if (!inRun && joy.active) stopJoystick();
  else if (autoOn && joy.active) stopJoystick();
  else if (!joy.active) updateJoystickInfo();
  updateMapToolbar();
  renderStatus();
}

function updateMapToolbar() {
  const running = isRunningMode();
  const canGuide = !!selectedGuideGroup();
  if (mapTool === 'direct' && running) mapTool = 'drag';
  if (mapTool === 'guide-edit' && !canGuide) mapTool = 'drag';
  $('mapDirectBtn').disabled = running;
  $('mapGuideEditBtn').disabled = !canGuide;
  $('browserLocateBtn').disabled = !shellConnected || running;
  for (const btn of document.querySelectorAll('[data-map-tool]')) {
    const active = btn.dataset.mapTool === mapTool;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const follow = $('mapFollowBtn');
  follow.classList.toggle('active', mapFollow);
  follow.setAttribute('aria-pressed', String(mapFollow));
  renderGuideMarkers();
}

function isRunningMode() {
  return runActive || runPaused || runStopping;
}

function updateStartStep() {
  const btn = $('stepShellBtn');
  renderSavedPhone();
  const s = shellSvc;
  if (!s) {
    btn.textContent = '启动';
    btn.disabled = true;
    $('stepShellState').innerHTML = '<span class="muted">读取中...</span>';
    return;
  }
  const running = s.running;
  if (running) {
    btn.textContent = startBusy ? '启动中...' : '停止';
    btn.disabled = startBusy || !s.owned;
  } else {
    btn.textContent = startBusy ? '启动中...' : '启动';
    btn.disabled = startBusy || !s.local;
  }
  const state = running
    ? badge(s.owned ? '运行中' : '运行中（外部）', s.owned ? 'ok' : 'info')
    : badge('未运行', 'muted');
  $('stepShellState').innerHTML = state + (s.pid ? ' <span class="muted">PID ' + esc(s.pid) + '</span>' : '') + ' ' + mono(s.url);
}

async function applyStartupPhone() {
  const savedDevice = savedPhone && savedPhone.device ? savedPhone.device : {};
  const fromForm = !Object.keys(savedDevice).length;
  const device = fromForm ? readUaForm() : savedDevice;
  const location = savedPhone ? savedPhone.location : null;
  const sensorPush = savedPhone ? savedPhone.sensorPush : null;
  const restored = [];
  if (Object.keys(device).length) {
    const result = await api('/api/shell/device', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(device),
    });
    renderState(result);
    if (fromForm) savePhonePart('device', result.device);
    restored.push('设备特征');
  }
  if (location) {
    const result = await api('/api/shell/location', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(location),
    });
    renderState(result);
    restored.push('定位');
  }
  if (sensorPush) {
    const result = await api('/api/shell/sensor-push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(sensorPush),
    });
    renderState(result);
    restored.push('传感器推送');
  }
  return { fromForm, restored };
}

async function startShell() {
  if (startBusy || !shellSvc) return;
  startBusy = true;
  updateStartStep();
  updateControls();
  try {
    if (!shellSvc.running) {
      await api('/api/services/shell/start', { method: 'POST' });
    }
    let outcome;
    try {
      outcome = await applyStartupPhone();
    } catch (e) {
      throw new Error('Shell 已启动，但注入失败：' + e.message);
    }
    await load(true, true);
    if (outcome.restored.length) {
      notice(outcome.fromForm ? '已保存并注入 UA 配置' : '已恢复' + outcome.restored.join('和'), 'ok');
    } else {
      notice('Shell 已启动', 'ok');
    }
    showStep(1);
  } catch (e) {
    notice(e.message, 'err');
    await refreshServices().catch(() => {});
    await load(true).catch(() => {});
  } finally {
    startBusy = false;
    updateStartStep();
    updateControls();
  }
}

async function stopShell() {
  const btn = $('stepShellBtn');
  btn.disabled = true;
  try {
    await api('/api/services/shell/stop', { method: 'POST' });
    notice('已停止 shell', 'ok');
    await load(true);
  } catch (e) {
    notice(e.message, 'err');
    await refreshServices().catch(() => {});
  } finally {
    updateStartStep();
    updateControls();
  }
}

function updateMapInfo() {
  $('mapInfo').textContent = mapLoc && mapView
    ? `定位 ${mapLoc.lat.toFixed(6)}, ${mapLoc.lng.toFixed(6)} · 缩放 ${mapView.getZoom()}`
    : '定位: --';
}

function ensureMap() {
  if (!mapView) {
    if (typeof L === 'undefined') {
      $('map').textContent = 'Leaflet 未加载，请先在 client 目录执行 npm install';
      return;
    }
    mapView = L.map('map', { preferCanvas: true }).setView([mapLoc ? mapLoc.lat : 32, mapLoc ? mapLoc.lng : 118], 16);
    mapView.createPane('guideFollow');
    mapView.getPane('guideFollow').style.zIndex = 450;
    mapView.createPane('autoTrail');
    mapView.getPane('autoTrail').style.zIndex = 470;
    const satellite = L.tileLayer('https://webst01.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', {
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: '© 高德地图',
    });
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    const amapStreet = L.tileLayer('https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: '© 高德地图',
    });
    satellite.addTo(mapView);
    L.control.layers({ '卫星图': satellite, '街道图': amapStreet, '街道图（OSM）': street }, null, { collapsed: false }).addTo(mapView);
    if (mapLoc) mapMarker = L.marker([mapLoc.lat, mapLoc.lng]).addTo(mapView);
    const locate = L.control({ position: 'topleft' });
    locate.onAdd = () => {
      const box = L.DomUtil.create('div', 'leaflet-bar');
      const link = L.DomUtil.create('a', 'map-locate-link', box);
      link.href = '#';
      link.title = '回到定位';
      link.textContent = '定位';
      L.DomEvent.on(link, 'click', (event) => {
        L.DomEvent.preventDefault(event);
        if (mapLoc) mapView.setView([mapLoc.lat, mapLoc.lng], mapView.getZoom());
      });
      L.DomEvent.disableClickPropagation(box);
      return box;
    };
    locate.addTo(mapView);
    mapView.on('zoomend', updateMapInfo);
    mapView.on('click', (event) => {
      if (tab !== 'home') return;
      if (mapTool === 'guide-edit') {
        addAutoGuide(event.latlng.lat, event.latlng.lng);
        return;
      }
      if (mapTool === 'direct') {
        if (isRunningMode()) return;
        setLocationFromMap(event.latlng.lat, event.latlng.lng);
      }
    });
    if (!mapResizeObserver && typeof ResizeObserver !== 'undefined') {
      mapResizeObserver = new ResizeObserver(() => {
        if (mapView) requestAnimationFrame(() => mapView.invalidateSize());
      });
      mapResizeObserver.observe($('map'));
    }
  }
  requestAnimationFrame(() => mapView.invalidateSize());
  updateMapInfo();
}

function setMapLocation(loc) {
  const lat = Number(loc.latitude);
  const lng = Number(loc.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (mapLoc && mapLoc.lat === lat && mapLoc.lng === lng) return;
  mapLoc = { lat, lng };
  if (!mapView) return;
  if (mapMarker) mapMarker.setLatLng([lat, lng]);
  else mapMarker = L.marker([lat, lng]).addTo(mapView);
  if (mapFollow) mapView.setView([lat, lng], mapView.getZoom());
  updateMapInfo();
}

function renderRoute(data, fit) {
  if (!mapView) return;
  if (!routeLayer) routeLayer = L.layerGroup().addTo(mapView);
  routeLayer.clearLayers();
  if (!data || !Array.isArray(data.routes)) return;
  const selected = Number(data.lineDefaultIndex) || 0;
  data.routes.forEach((route, index) => {
    const points = Array.isArray(route.points) ? route.points : [];
    if (points.length < 2) return;
    L.polyline(points, {
      color: index === selected ? '#07c160' : '#3388ff',
      weight: index === selected ? 5 : 3,
      opacity: index === selected ? 0.95 : 0.45,
      dashArray: index === selected ? '12 8' : null,
    }).addTo(routeLayer);
  });
  if (fit) {
    const route = data.routes[selected];
    const points = route && Array.isArray(route.points) ? route.points : [];
    if (points.length >= 2) {
      mapView.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 18 });
    }
  }
}

function renderAutoTrail(autorun) {
  if (!mapView) return;
  const path = autorun && Array.isArray(autorun.path) ? autorun.path : [];
  const last = path[path.length - 1];
  const pathKey = path.length ? `${path.length}|${path[0][0]}|${last[0]}|${last[1]}` : '0';
  if (pathKey !== autoPathKey) {
    autoPathKey = pathKey;
    if (!autoPathLine) autoPathLine = L.polyline([], { color: '#e67e22', weight: 4, opacity: 0.9, pane: 'autoTrail' }).addTo(mapView);
    autoPathLine.setLatLngs(path);
    if (path.length) {
      if (!autoPathStart) autoPathStart = L.circleMarker(path[0], { radius: 4, color: '#e67e22', weight: 2, fillOpacity: 0.6, pane: 'autoTrail' }).addTo(mapView);
      autoPathStart.setLatLng(path[0]);
    } else if (autoPathStart) {
      autoPathStart.setStyle({ opacity: 0, fillOpacity: 0 });
    }
  }
  const followKey = String(localPathVersion);
  if (followKey !== autoFollowKey) {
    autoFollowKey = followKey;
    if (!autoFollowLine) autoFollowLine = L.polyline([], { color: '#00e5ff', weight: 4, opacity: 0.95, pane: 'guideFollow' }).addTo(mapView);
    autoFollowLine.setLatLngs(localFollowPath);
  }
  renderGuideMarkers();
}

function renderGuideMarkers() {
  if (!mapView) return;
  if (!guideLayer) guideLayer = L.layerGroup().addTo(mapView);
  if (guideDragIndex >= 0) return;
  const guides = localGuidePoints();
  const key = mapTool + '|' + JSON.stringify(guides);
  if (key === guideLayerKey) return;
  guideLayerKey = key;
  guideLayer.clearLayers();
  guides.forEach((guide, index) => {
    const marker = L.marker([guide[0], guide[1]], {
      icon: L.divIcon({
        className: 'guide-marker',
        html: `<span>${index + 1}</span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      }),
      draggable: mapTool === 'guide-edit',
      interactive: mapTool === 'guide-edit',
      bubblingMouseEvents: false,
    }).addTo(guideLayer);
    marker.on('dragstart', () => { guideDragIndex = index; });
    marker.on('dragend', async () => {
      const position = marker.getLatLng();
      moveAutoGuide(index, position.lat, position.lng);
      guideDragIndex = -1;
      guideLayerKey = '';
      renderGuideMarkers();
    });
    marker.on('click', (event) => {
      if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
    });
    marker.on('dblclick', (event) => {
      if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
      if (mapTool === 'guide-edit') removeAutoGuide(index);
    });
  });
}

function renderRouteInfo(data, error) {
  const info = $('routeInfo');
  const select = $('routeSelect');
  if (!data) {
    info.innerHTML = `<p class="muted">${esc(error || '暂无路线')}</p>`;
    select.innerHTML = '<option>--</option>';
    select.disabled = true;
    return;
  }
  const t = data.task || {};
  const routes = Array.isArray(data.routes) ? data.routes : [];
  const selected = Number(data.lineDefaultIndex) || 0;
  info.innerHTML = kv([
    ['任务', esc(t.name || '无')],
    ['里程', t.mileage !== undefined ? mono(t.mileage) + ' <span class="muted">km</span>' : '<span class="muted">-</span>'],
    ['fitDegree', esc(t.fitDegree ?? '-')],
    ['路线', esc(routes.length + ' 条')],
  ]);
  select.innerHTML = routes.length
    ? routes.map((r, i) => `<option${i === selected ? ' selected' : ''}>${esc(r.name || r.id || '路线 ' + (i + 1))}</option>`).join('')
    : '<option>无</option>';
  select.disabled = routes.length === 0;
}

async function refreshRoute(fit) {
  if (tab !== 'home' || (step !== 2 && step !== 3)) return;
  if (!shellConnected || !loggedIn) {
    routeData = null;
    renderRoute(null);
    renderRouteInfo(null, '请先连接 shell 并登录');
    refreshGuideSelection();
    return;
  }
  if (routeLoading) { routeQueued = true; return; }
  routeLoading = true;
  try {
    const runType = Number($('runMode').value) || 0;
    const data = await api('/api/shell/route?runType=' + runType);
    routeData = data;
    renderRoute(data, !!fit);
    renderRouteInfo(data, null);
    refreshGuideSelection();
  } catch (e) {
    routeData = null;
    renderRoute(null);
    renderRouteInfo(null, e.message);
    refreshGuideSelection();
  } finally {
    routeLoading = false;
    if (routeQueued) {
      routeQueued = false;
      refreshRoute(fit);
    }
  }
}

async function setLocationFromMap(latitude, longitude) {
  if (isRunningMode()) return;
  try {
    const result = await api('/api/shell/location', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ latitude, longitude }),
    });
    renderState(result);
    savePhonePart('location', result.location);
    notice(`已设置地图位置 ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`, 'ok');
    await load(true);
    await refreshRoute(false);
  } catch (e) {
    notice(e.message, 'err');
  }
}

function addAutoGuide(latitude, longitude) {
  if (!selectedGuideGroup()) {
    notice('请先在“设置”中选择引导路线', 'err');
    return;
  }
  if (!ensureSnake()) {
    notice('当前没有可跟随的路线', 'err');
    return;
  }
  snake.addGuide(latitude, longitude);
  updateLocalRoute();
}

function moveAutoGuide(index, latitude, longitude) {
  if (!snake) return;
  const guides = localGuidePoints();
  if (!guides[index]) return;
  guides[index] = [latitude, longitude];
  snake.setGuides(guides);
  updateLocalRoute();
}

function removeAutoGuide(index) {
  if (!snake) return;
  const guides = localGuidePoints();
  if (!guides[index]) return;
  guides.splice(index, 1);
  snake.setGuides(guides);
  updateLocalRoute();
}

function gaitStep(dt, speed, stopped) {
  const baseCadence = stopped ? 1.1 : clampValue(2.3 + speed * 0.16, 2.2, 3.6);
  const baseAmp = stopped ? 0.05 : clampValue(0.35 + speed * 0.28, 0.3, 2.6);
  if (!simpleGait.cadence) {
    simpleGait.cadence = baseCadence;
    simpleGait.amp = baseAmp;
  }
  simpleGait.phase += simpleGait.cadence * dt;
  if (simpleGait.phase >= 1) {
    simpleGait.phase -= Math.floor(simpleGait.phase);
    simpleGait.cadence = clampValue(baseCadence * (1 + 0.035 * gauss()), 1.8, 4);
    simpleGait.amp = clampValue(baseAmp * (1 + 0.07 * gauss()), 0.15, 4);
  }
  const theta = simpleGait.phase * Math.PI * 2;
  const turn = clampValue(simpleGait.turnRate, -2.5, 2.5);
  const sway = 0.75 + speed * 0.08;
  return {
    accelerometer: {
      x: simpleGait.amp * 0.22 * Math.sin(theta) + clampValue(speed * turn * 0.12, -1, 1) + gauss() * 0.05,
      y: simpleGait.amp * 0.1 * Math.cos(theta * 2 + 0.5) + gauss() * 0.05,
      z: 9.8 + simpleGait.amp * Math.cos(theta) + gauss() * 0.08,
    },
    gyroscope: {
      x: 0.22 * sway * Math.sin(theta + 0.4) + gauss() * 0.03,
      y: 0.16 * sway * Math.cos(theta) + gauss() * 0.03,
      z: turn + 0.12 * sway * Math.sin(theta) + gauss() * 0.04,
    },
  };
}

function advanceGaitHeading(heading, dt) {
  if (heading === null || simpleGait.heading === null) {
    if (heading !== null) simpleGait.heading = heading;
    simpleGait.turnRate += (0 - simpleGait.turnRate) * Math.min(1, dt / 0.35);
    return;
  }
  let diff = heading - simpleGait.heading;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const rawTurn = diff / dt;
  simpleGait.turnRate += (clampValue(rawTurn, -2.5, 2.5) - simpleGait.turnRate) * Math.min(1, dt / 0.35);
  simpleGait.heading = heading;
}

function joystickVector() {
  const r = Math.hypot(joy.x, joy.y);
  if (!r) return { x: 0, y: 0, r: 0 };
  return { x: joy.x / r, y: joy.y / r, r: Math.min(1, r) };
}

function updateJoystickInfo() {
  const speedEl = $('joystickSpeed');
  if (speedEl) speedEl.textContent = (JOY_SPEED * Math.min(1, Math.hypot(joy.x, joy.y))).toFixed(1) + ' m/s';
  const hint = $('joystickHint');
  if (hint) {
    hint.textContent = runActive
      ? '拖动控制方向'
      : (runPaused ? '暂停中，拖动恢复' : '开始跑步后拖动');
  }
}

function setJoystickFromEvent(event) {
  const el = $('joystick');
  const rect = el.getBoundingClientRect();
  const max = rect.width / 2 - 22;
  let x = (event.clientX - (rect.left + rect.width / 2)) / max;
  let y = (event.clientY - (rect.top + rect.height / 2)) / max;
  const r = Math.hypot(x, y);
  if (r > 1) { x /= r; y /= r; }
  joy.x = x;
  joy.y = y;
  const knob = $('joystickKnob');
  if (knob) knob.style.transform = `translate(${x * max}px, ${y * max}px)`;
  updateJoystickInfo();
}

function stopJoystick() {
  joy.active = false;
  if (joy.timer) { clearTimeout(joy.timer); joy.timer = null; }
  joy.x = 0;
  joy.y = 0;
  joy.pos = null;
  const el = $('joystick');
  if (el) el.classList.remove('dragging');
  const knob = $('joystickKnob');
  if (knob) knob.style.transform = 'translate(0px, 0px)';
  updateJoystickInfo();
}

async function joyTick() {
  if (!joy.active) return;
  if ((!runActive && !runPaused) || tab !== 'home' || step !== 3 || runTab !== 'simple') { stopJoystick(); return; }
  const v = joystickVector();
  const now = Date.now();
  const dt = Math.max(0.02, Math.min(1, (now - joy.lastAt) / 1000));
  joy.lastAt = now;
  const moving = v.r > 0.05;
  const speed = moving ? JOY_SPEED * v.r : 0;
  advanceGaitHeading(moving ? Math.atan2(v.x, -v.y) : null, dt);
  const sample = gaitStep(dt, speed, !moving);
  const calls = [];
  if (moving) {
    if (!joy.pos && mapLoc) joy.pos = { lat: mapLoc.lat, lng: mapLoc.lng };
    if (joy.pos) {
      const dist = speed * dt;
      const lat = joy.pos.lat + (-v.y * dist) / 111320;
      const lng = joy.pos.lng + (v.x * dist) / ((111320 * Math.cos(lat * Math.PI / 180)) || 1);
      joy.pos = { lat, lng };
      joy.distance += dist;
    }
  }
  if (now - joy.gpsAt >= JOY_GPS_INTERVAL) {
    joy.gpsAt = now;
    if (joy.pos) {
      calls.push(api('/api/shell/location', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          latitude: joy.pos.lat,
          longitude: joy.pos.lng,
          speed,
          altitude: joy.altitude + altitudeOffset(joy.distance),
        }),
      }));
    }
  }
  calls.push(api('/api/shell/accelerometer', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(sample.accelerometer),
  }));
  calls.push(api('/api/shell/gyroscope', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(sample.gyroscope),
  }));
  try {
    const results = await Promise.all(calls);
    renderState(results[results.length - 1]);
  } catch (e) {
    notice('摇杆移动失败: ' + e.message, 'err');
    stopJoystick();
    return;
  }
  if (joy.active) joy.timer = setTimeout(joyTick, JOY_TICK);
}

function startJoystick(event) {
  if (event.button !== undefined && event.button !== 0) return;
  if (!runActive && !runPaused) { notice('先开始跑步，再使用摇杆', 'err'); return; }
  if (autorunRunning()) { notice('自动跑运行中，请先停止自动跑再使用摇杆', 'err'); return; }
  if (!shellConnected) { notice('Shell 未连接', 'err'); return; }
  event.preventDefault();
  const el = $('joystick');
  joy.active = true;
  joy.pos = mapLoc ? { lat: mapLoc.lat, lng: mapLoc.lng } : null;
  const loc = (shellState && shellState.location) || {};
  joy.altitude = Number.isFinite(Number(loc.altitude)) ? Number(loc.altitude) : 0;
  joy.distance = 0;
  joy.lastAt = Date.now();
  joy.gpsAt = joy.lastAt;
  el.classList.add('dragging');
  try { el.setPointerCapture(event.pointerId); } catch (e) {}
  setJoystickFromEvent(event);
  joy.timer = setTimeout(joyTick, JOY_TICK);
}

async function idleNoiseTick() {
  if (idleNoiseBusy || joy.active || autorunRunning()) return;
  if (!(runActive || runPaused) || !shellConnected || !mapLoc) return;
  idleNoiseBusy = true;
  try {
    const now = Date.now();
    advanceGaitHeading(null, 0.1);
    const sample = gaitStep(0.1, 0, true);
    const calls = [
      api('/api/shell/accelerometer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(sample.accelerometer),
      }),
      api('/api/shell/gyroscope', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(sample.gyroscope),
      }),
    ];
    if (now - idleGpsAt >= 1000) {
      idleGpsAt = now;
      const jitter = (scale) => (Math.random() * 2 - 1) * scale;
      const latitude = mapLoc.lat + jitter(0.03) / 111320;
      const longitude = mapLoc.lng + jitter(0.03) / ((111320 * Math.cos(mapLoc.lat * Math.PI / 180)) || 1);
      const loc = (shellState && shellState.location) || {};
      const altitude = Number.isFinite(Number(loc.altitude)) ? Number(loc.altitude) : 0;
      calls.push(api('/api/shell/location', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ latitude, longitude, speed: 0, altitude }),
      }));
    }
    const results = await Promise.all(calls);
    renderState(results[results.length - 1]);
  } catch (e) {
  } finally {
    idleNoiseBusy = false;
  }
}

function formatPace(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--';
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, '0')}"`;
}

function readAutoPace() {
  const minutes = Number($('autoPaceMin').value);
  const seconds = Number($('autoPaceSec').value);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || minutes < 0 || seconds < 0 || seconds >= 60) return null;
  const total = Math.round(minutes * 60 + seconds);
  return total >= 120 && total <= 1200 ? total : null;
}

function readAutoJitter() {
  const value = Number($('autoJitter').value);
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(25, value)) / 100;
}

function readAutoStops() {
  const every = Number($('autoStopEvery').value);
  const duration = Number($('autoStopDuration').value);
  if (!Number.isFinite(every) || !Number.isFinite(duration)) return null;
  return {
    every: Math.max(0, Math.min(3600, every)),
    duration: Math.max(1, Math.min(300, duration)),
  };
}

function readAutoForce(id) {
  const value = Number($(id).value);
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, value));
}

function currentAutoRoute() {
  if (routeData && Array.isArray(routeData.routes)) {
    const route = routeData.routes[Number(routeData.lineDefaultIndex) || 0];
    if (route && Array.isArray(route.points) && route.points.length >= 2) return route;
  }
  return null;
}

function routeSignature(route) {
  const points = route && Array.isArray(route.points) ? route.points : [];
  if (points.length < 2) return '';
  const first = points[0];
  const last = points[points.length - 1];
  return `${route.id || route.name || ''}|${points.length}|${first[0]}|${first[1]}|${last[0]}|${last[1]}`;
}

function readGuideStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(GUIDE_STORE_KEY) || 'null');
    if (raw && typeof raw === 'object' && raw.routes && typeof raw.routes === 'object') {
      if (raw.forces && raw.recent) {
        const entry = raw.routes[JSON.stringify([raw.recent.taskId, raw.recent.routeId])];
        const group = entry && Array.isArray(entry.groups)
          ? entry.groups.find((g) => g.id === raw.recent.groupId)
          : null;
        if (group) {
          const externalForce = Number(raw.forces.externalForce);
          const internalForce = Number(raw.forces.internalForce);
          if (Number.isFinite(externalForce)) group.externalForce = externalForce;
          if (Number.isFinite(internalForce)) group.internalForce = internalForce;
        }
      }
      return {
        routes: raw.routes,
        recent: raw.recent && typeof raw.recent === 'object' ? raw.recent : null,
      };
    }
  } catch (e) {}
  return { routes: {}, recent: null };
}

function writeGuideStore() {
  try {
    localStorage.setItem(GUIDE_STORE_KEY, JSON.stringify(guideStore));
  } catch (e) {}
}

function currentRouteIdentity() {
  const route = currentAutoRoute();
  if (!route) return null;
  const task = routeData.task || {};
  const taskId = String(task.id || task.name || '');
  const routeId = String(route.id || route.name || '');
  if (!taskId || !routeId) return null;
  return { key: JSON.stringify([taskId, routeId]), taskId, routeId };
}

function guideEntry(identity) {
  const idn = identity || currentRouteIdentity();
  if (!idn) return null;
  const entry = guideStore.routes[idn.key];
  return entry && Array.isArray(entry.groups) ? entry : null;
}

function ensureGuideEntry(identity) {
  let entry = guideEntry(identity);
  if (!entry) {
    entry = { groups: [] };
    guideStore.routes[identity.key] = entry;
  }
  return entry;
}

function applyGuideForces(group) {
  if (!group) return;
  for (const [key, id] of [['externalForce', 'autoExternalForce'], ['internalForce', 'autoInternalForce']]) {
    const value = Number(group[key]);
    if (Number.isFinite(value)) $(id).value = value;
  }
}

function selectedGuideGroup() {
  const idn = currentRouteIdentity();
  if (!idn || activeGuideKey !== idn.key || !activeGuideId) return null;
  const entry = guideEntry(idn);
  const group = entry && entry.groups.find((g) => g.id === activeGuideId);
  return group && Array.isArray(group.points) ? group : null;
}

function renderGuideSelect() {
  const select = $('guideSelect');
  const add = $('guideAdd');
  if (!select || !add) return;
  const idn = currentRouteIdentity();
  if (!idn) {
    select.innerHTML = '<option value="">无路线</option>';
    select.disabled = true;
    add.disabled = true;
    return;
  }
  const entry = guideEntry(idn);
  const groups = entry ? entry.groups : [];
  const selected = activeGuideKey === idn.key && groups.some((g) => g.id === activeGuideId) ? activeGuideId : '';
  const options = groups.map((g) => {
    const count = Array.isArray(g.points) ? g.points.length : 0;
    return `<option value="${esc(g.id)}"${g.id === selected ? ' selected' : ''}>${esc(g.name || '引导路线')} (${count})</option>`;
  }).join('');
  select.innerHTML = `<option value="">${groups.length ? '未选择' : '无引导路线'}</option>${options}`;
  select.disabled = false;
  add.disabled = false;
}

function refreshGuideSelection() {
  const idn = currentRouteIdentity();
  if (!idn) {
    activeGuideKey = '';
    activeGuideId = '';
    snake = null;
    localRouteKey = '';
    localFollowPath = [];
    localPathVersion++;
    renderGuideSelect();
    renderAutoTrail(autorunState());
    updateAutoUi();
    updateControls();
    return;
  }
  if (activeGuideKey !== idn.key) {
    activeGuideKey = idn.key;
    activeGuideId = '';
    snake = null;
    localRouteKey = '';
  }
  if (!selectedGuideGroup()) {
    const recent = guideStore.recent;
    const entry = guideEntry(idn);
    const group = recent && recent.taskId === idn.taskId && recent.routeId === idn.routeId && entry
      ? entry.groups.find((g) => g.id === recent.groupId)
      : null;
    if (group) {
      activeGuideId = group.id;
      applyGuideForces(group);
      snake = null;
      localRouteKey = '';
    }
  }
  if (!selectedGuideGroup()) {
    snake = null;
    localRouteKey = '';
    localFollowPath = [];
    localPathVersion++;
  } else if (!snake) {
    ensureSnake();
  }
  renderGuideSelect();
  renderAutoTrail(autorunState());
  updateAutoUi();
  updateControls();
}

function selectGuideGroup(groupId) {
  const idn = currentRouteIdentity();
  if (!idn) return;
  const entry = guideEntry(idn);
  const group = groupId && entry ? entry.groups.find((g) => g.id === groupId) : null;
  activeGuideKey = idn.key;
  activeGuideId = group ? group.id : '';
  snake = null;
  localRouteKey = '';
  guideStore.recent = group ? { taskId: idn.taskId, routeId: idn.routeId, groupId: group.id } : null;
  writeGuideStore();
  applyGuideForces(group);
  refreshGuideSelection();
  if (group && autorunRunning()) updateLocalRoute();
}

function createGuideGroup() {
  const idn = currentRouteIdentity();
  if (!idn) return;
  const entry = ensureGuideEntry(idn);
  let index = entry.groups.length + 1;
  const names = new Set(entry.groups.map((g) => g.name));
  while (names.has('引导路线 ' + index)) index++;
  const group = {
    id: 'guide-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    name: '引导路线 ' + index,
    points: [],
    externalForce: readAutoForce('autoExternalForce'),
    internalForce: readAutoForce('autoInternalForce'),
    updatedAt: Date.now(),
  };
  entry.groups.push(group);
  selectGuideGroup(group.id);
  notice('已新建 ' + group.name, 'ok');
}

function deleteGuideGroup() {
  const idn = currentRouteIdentity();
  const entry = guideEntry(idn);
  const group = selectedGuideGroup();
  if (!idn || !entry || !group) return;
  if (autorunRunning()) {
    notice('自动跑运行中，请先停止自动跑', 'err');
    return;
  }
  if (!confirm(`删除引导路线“${group.name}”？`)) return;
  entry.groups = entry.groups.filter((g) => g.id !== group.id);
  if (!entry.groups.length) delete guideStore.routes[idn.key];
  activeGuideId = '';
  snake = null;
  localRouteKey = '';
  guideStore.recent = null;
  writeGuideStore();
  refreshGuideSelection();
  notice('已删除 ' + group.name, 'ok');
}

function ensureSnake() {
  const route = currentAutoRoute();
  if (!route) return null;
  const key = routeSignature(route);
  if (snake && localRouteKey === key) return snake;
  localRouteKey = key;
  snake = new Snake(route.points);
  const group = selectedGuideGroup();
  if (group && group.points.length) snake.setGuides(group.points);
  const externalForce = readAutoForce('autoExternalForce');
  const internalForce = readAutoForce('autoInternalForce');
  if (externalForce !== null && internalForce !== null) snake.setForces(externalForce, internalForce);
  localFollowPath = snake.path();
  localPathVersion++;
  return snake;
}

function localGuidePoints() {
  return snake ? snake.guidePoints() : [];
}

function scheduleAutoPathSync() {
  if (!autorunRunning()) return;
  autoPathDirty = true;
  clearTimeout(autoPathTimer);
  autoPathTimer = setTimeout(flushAutoPath, 80);
}

async function flushAutoPath() {
  autoPathTimer = null;
  if (autoPathSending || !autoPathDirty) return;
  autoPathDirty = false;
  autoPathSending = true;
  try {
    await api('/api/shell/autorun/path', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: localFollowPath }),
    });
  } catch (e) {
    if (autorunRunning()) notice(e.message, 'err');
  } finally {
    autoPathSending = false;
    if (autoPathDirty) scheduleAutoPathSync();
  }
}

function updateLocalRoute(send = true) {
  localFollowPath = snake ? snake.path() : [];
  localPathVersion++;
  const idn = currentRouteIdentity();
  const group = selectedGuideGroup();
  if (idn && group && snake) {
    group.points = snake.guidePoints();
    const externalForce = readAutoForce('autoExternalForce');
    const internalForce = readAutoForce('autoInternalForce');
    if (externalForce !== null) group.externalForce = externalForce;
    if (internalForce !== null) group.internalForce = internalForce;
    group.updatedAt = Date.now();
    guideStore.recent = { taskId: idn.taskId, routeId: idn.routeId, groupId: group.id };
    writeGuideStore();
    renderGuideSelect();
  }
  renderAutoTrail(autorunState());
  updateAutoUi();
  if (send) scheduleAutoPathSync();
}

function applyAutoForces() {
  clearTimeout(autoForceTimer);
  const group = selectedGuideGroup();
  if (!group) return;
  const externalForce = readAutoForce('autoExternalForce');
  const internalForce = readAutoForce('autoInternalForce');
  if (externalForce === null || internalForce === null) return;
  group.externalForce = externalForce;
  group.internalForce = internalForce;
  writeGuideStore();
  autoForceTimer = setTimeout(() => {
    autoForceTimer = null;
    if (!snake) return;
    if (!snake.setForces(externalForce, internalForce)) return;
    updateLocalRoute();
  }, 120);
}

function autorunState() {
  return (shellState && shellState.autorun) || null;
}

function autorunRunning() {
  const ar = autorunState();
  return !!(ar && ar.running);
}

function readAutoConfig() {
  const paceSec = readAutoPace();
  if (paceSec === null) throw new Error('配速需在 2\'00" 到 20\'00" 之间');
  const jitter = readAutoJitter();
  if (jitter === null) throw new Error('配速波动必须是数字');
  const stops = readAutoStops();
  if (!stops) throw new Error('停顿参数必须是数字');
  const offsetRange = Number($('autoOffsetRange').value);
  if (!Number.isFinite(offsetRange)) throw new Error('路线偏移半径必须是数字');
  return {
    paceSec,
    jitter,
    stopEvery: stops.every,
    stopDuration: stops.duration,
    loop: $('autoLoop').checked,
    offsetRange: Math.max(0, Math.min(500, offsetRange)),
  };
}

function isEditingAutoConfig() {
  const active = document.activeElement && document.activeElement.id;
  return ['autoPaceMin', 'autoPaceSec', 'autoJitter', 'autoStopEvery', 'autoStopDuration', 'autoOffsetRange'].includes(active);
}

function syncAutoConfig(force) {
  const ar = autorunState();
  if (!ar || !ar.config) return;
  if (!force && (isEditingAutoConfig() || autoConfigPending)) return;
  const c = ar.config;
  const total = Math.round(Number(c.paceSec) || 0);
  $('autoPaceMin').value = Math.floor(total / 60);
  $('autoPaceSec').value = total % 60;
  $('autoJitter').value = Math.round((Number(c.jitter) || 0) * 100);
  $('autoStopEvery').value = c.stopEvery ?? 0;
  $('autoStopDuration').value = c.stopDuration ?? 15;
  $('autoLoop').checked = c.loop !== false;
  $('autoOffsetRange').value = c.offsetRange ?? 3;
}

async function postAuto(body) {
  const result = await api('/api/shell/autorun', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  renderState(result);
  return result;
}

function applyAutoSettings() {
  clearTimeout(autoConfigTimer);
  const seq = ++autoConfigSeq;
  autoConfigPending = seq;
  autoConfigTimer = setTimeout(async () => {
    autoConfigTimer = null;
    try {
      let config;
      try { config = readAutoConfig(); } catch (e) { return; }
      await postAuto(config);
    } catch (e) {
      notice(e.message, 'err');
    } finally {
      if (autoConfigPending === seq) autoConfigPending = 0;
    }
  }, 200);
}

async function startAuto() {
  if (autorunRunning()) return;
  if (!runActive || !shellState || !shellConnected) throw new Error('请先开始跑步');
  if (!selectedGuideGroup()) throw new Error('请先在“设置”中选择引导路线');
  const current = ensureSnake();
  if (!current) throw new Error('当前没有可跟随的路线');
  localFollowPath = current.path();
  localPathVersion++;
  renderAutoTrail(autorunState());
  clearTimeout(autoPathTimer);
  autoPathTimer = null;
  autoPathDirty = false;
  await postAuto({ action: 'start', ...readAutoConfig(), path: localFollowPath });
  notice('自动跑已开始', 'ok');
}

async function stopAuto(message) {
  if (!autorunRunning()) return;
  clearTimeout(autoPathTimer);
  autoPathTimer = null;
  autoPathDirty = false;
  await postAuto({ action: 'stop' });
  notice(message || '自动跑已停止', 'ok');
}

function updateAutoUi() {
  const stateEl = $('autoState');
  if (!stateEl) return;
  $('autoPanel').hidden = !autorunRunning();
  const ar = autorunState();
  const route = currentAutoRoute();
  const guideGroup = selectedGuideGroup();
  const guideCount = localGuidePoints().length;
  const badges = [];
  if (ar && ar.running) {
    badges.push(badge('自动跟随中', 'ok'));
    if (ar.mode === 'join') badges.push(badge('正在回到路线', 'warn'));
    if (ar.stopped) badges.push(badge('突然停顿', 'warn'));
    badges.push(badge(ar.loop ? '循环' : '单程', 'info'));
  } else {
    badges.push(badge('未启动', 'muted'));
    if (!route) badges.push(badge('没有路线', 'bad'));
  }
  if (guideGroup) badges.push(badge(guideGroup.name, 'info'));
  if (!guideGroup && route) badges.push(badge('未选引导路线', 'bad'));
  if (guideCount) badges.push(badge('引导点 ' + guideCount, 'info'));
  stateEl.innerHTML = badges.join('');
  const s = ar && ar.running ? ar : null;
  $('autoPaceNow').textContent = s && s.currentPace ? formatPace(s.currentPace) : '--';
  $('autoOffset').textContent = s ? Math.hypot((s.offset && s.offset.x) || 0, (s.offset && s.offset.y) || 0).toFixed(1) + ' m' : '--';
  $('autoDistance').textContent = s ? (s.traveled >= 1000 ? (s.traveled / 1000).toFixed(2) + ' km' : Math.round(s.traveled) + ' m') : '--';
  if (s) {
    const stop = s.stopped ? `，停顿中 ${s.stopRemaining.toFixed(1)} s` : '';
    const name = route ? route.name || route.id || '--' : '--';
    $('autoHint').textContent = `路线 ${name} / ${Math.round(s.routeLength)} m，目标配速 ${formatPace(ar.config && ar.config.paceSec)}${stop}。`;
    return;
  }
  if (ar && ar.message) {
    $('autoHint').textContent = ar.message;
    return;
  }
  $('autoHint').textContent = route
    ? guideGroup
      ? `路线 ${route.name || route.id || '--'}，引导路线 ${guideGroup.name}，开始跑步后可自动跟随。`
      : '请先在“设置”中选择引导路线，再开始跑步和自动跟随。'
    : '当前没有可跟随的路线，请先在“设置”中选择阳光跑任务和路线。';
}

function showTab(name) {
  tab = name;
  for (const btn of document.querySelectorAll('#mainTabs .tab')) {
    btn.classList.toggle('active', btn.dataset.tab === name);
  }
  for (const page of document.querySelectorAll('main.page')) {
    page.hidden = page.id !== 'page-' + name;
  }
  if (name === 'home' && mapView) requestAnimationFrame(() => mapView.invalidateSize());
  renderMpMessages();
}

const miniBody = $('miniBody');
function layoutMini() {
  if (miniBody.hidden) return;
  const top = document.querySelector('.topbar').offsetHeight + 12;
  const avail = window.innerHeight - top - document.querySelector('.mini-head').offsetHeight - 24;
  const scale = Math.max(0.25, Math.min(1, (window.innerWidth - 32) / 410, avail / 864));
  $('miniPanel').style.top = top + 'px';
  $('miniScale').style.transform = `scale(${scale})`;
  miniBody.style.width = Math.round(410 * scale) + 'px';
  miniBody.style.height = Math.round(864 * scale) + 'px';
  document.querySelector('.mini-head').style.width = miniBody.style.width;
}

function toggleMini() {
  const open = miniBody.hidden;
  miniBody.hidden = !open;
  $('miniPanel').classList.toggle('open', open);
  $('miniToggle').hidden = open;
  $('miniToggle').setAttribute('aria-expanded', String(open));
  if (open) {
    const frame = $('miniappFrame');
    if (!frame.getAttribute('src')) frame.src = frame.dataset.src;
    layoutMini();
  }
}

function showStep(index) {
  step = Math.max(0, Math.min(4, index));
  for (const section of document.querySelectorAll('#page-home .step')) {
    section.hidden = Number(section.dataset.step) !== step;
  }
  for (const btn of document.querySelectorAll('#stepper .step-btn')) {
    const i = Number(btn.dataset.step);
    btn.classList.toggle('active', i === step);
    btn.classList.toggle('done', i < step);
  }
  if (step === 2 || step === 3) {
    const slot = document.querySelector(`.map-slot[data-map-slot="${step}"]`);
    if (slot && $('mapWrap').parentElement !== slot) slot.appendChild($('mapWrap'));
    requestAnimationFrame(() => {
      ensureMap();
      if (step === 2) refreshRoute(true);
      if (step === 3) {
        drawSensorCharts();
        renderRoute(routeData, false);
        renderAutoTrail(shellState && shellState.autorun);
      }
    });
    if (step === 3 && (runActive || runPaused) && !currentAutoRoute()) {
      refreshRoute(false).catch(() => {});
    }
  }
  renderMpMessages();
}

document.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-action]');
  if (!btn || btn.disabled) return;
  let spec;
  try {
    spec = await runAction(btn.dataset.action);
  } catch (e) {
    notice(e.message, 'err');
    return;
  }
  if (!spec) return;
  if (!spec.path) {
    if (spec.step !== undefined) showStep(spec.step);
    return;
  }

  if (spec.path === '/run') beginMpRun();
  setBusy(btn, true);
  try {
    const result = await api('/api/shell' + spec.path, {
      method: spec.method || 'POST',
      headers: spec.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: spec.body !== undefined ? JSON.stringify(spec.body) : undefined,
    });
    renderState(result);
    if (spec.path === '/sensor-push') {
      const body = spec.body || {};
      if (body.gps && body.gps.enabled !== undefined) $('muteGps').checked = !body.gps.enabled;
      const accOn = body.accelerometer && body.accelerometer.enabled;
      const gyroOn = body.gyroscope && body.gyroscope.enabled;
      if (accOn !== undefined || gyroOn !== undefined) $('muteSensors').checked = !(accOn || gyroOn);
    }
    if (spec.path === '/device') savePhonePart('device', result.device);
    else if (spec.path === '/location') savePhonePart('location', result.location);
    else if (spec.path === '/sensor-push') savePhonePart('sensorPush', result.sensorPush);
    notice(spec.done, 'ok');
    if (spec.step !== undefined) showStep(spec.step);
    else if (btn.dataset.gotoStep !== undefined) showStep(Number(btn.dataset.gotoStep));
    await load(true);
    if (spec.path === '/location' && tab === 'home' && step === 2) await refreshRoute(false);
  } catch (e) {
    notice(e.message, 'err');
    if (spec.path === '/run') mpRunActive = false;
    if (e && e.web) {
      webConnected = false;
      updateControls();
    }
  } finally {
    setBusy(btn, false);
    updateControls();
  }
});

document.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-op][data-service]');
  if (!btn || btn.disabled) return;
  const { op, service, gotoStep } = btn.dataset;
  btn.disabled = true;
  try {
    await api(`/api/services/${service}/${op}`, { method: 'POST' });
    notice((op === 'start' ? '已启动 ' : '已停止 ') + service, 'ok');
    await load(true);
    if (gotoStep) showStep(Number(gotoStep));
  } catch (e) {
    notice(e.message, 'err');
    await refreshServices();
  } finally {
    btn.disabled = false;
    updateStartStep();
  }
});

$('stepShellBtn').addEventListener('click', () => {
  if (shellSvc && shellSvc.running) {
    stopShell();
    return;
  }
  startShell();
});

$('savedPhone').addEventListener('click', (event) => {
  if (!event.target.closest('[data-clear-phone]') || !savedPhone) return;
  if (!confirm('清除浏览器里保存的设备特征和定位？')) return;
  try { localStorage.removeItem(PHONE_KEY); } catch (e) {}
  savedPhone = null;
  savedPhoneHtml = '';
  updateStartStep();
  notice('已清除保存的手机状态', 'ok');
});

window.addEventListener('storage', (event) => {
  if (event.key !== PHONE_KEY && event.key !== null) return;
  savedPhone = readSavedPhone();
  savedPhoneHtml = '';
  updateStartStep();
});

$('cameraFile').addEventListener('change', () => {
  const file = $('cameraFile').files[0];
  const preview = $('cameraPreview');
  if (preview.src) URL.revokeObjectURL(preview.src);
  if (!file) {
    preview.hidden = true;
    preview.removeAttribute('src');
    return;
  }
  preview.src = URL.createObjectURL(file);
  preview.hidden = false;
});

$('mainTabs').addEventListener('click', (event) => {
  const btn = event.target.closest('.tab');
  if (btn) showTab(btn.dataset.tab);
});

$('miniToggle').addEventListener('click', toggleMini);
$('miniClose').addEventListener('click', toggleMini);

$('stepper').addEventListener('click', (event) => {
  const btn = event.target.closest('.step-btn');
  if (btn) showStep(Number(btn.dataset.step));
});

$('runTabs').addEventListener('click', (event) => {
  const btn = event.target.closest('.sub-tab');
  if (!btn) return;
  for (const b of document.querySelectorAll('#runTabs .sub-tab')) b.classList.toggle('active', b === btn);
  runTab = btn.dataset.runTab;
  $('runSimple').hidden = runTab !== 'simple';
  $('runAuto').hidden = runTab !== 'auto';
  $('runAdvanced').hidden = runTab !== 'advanced';
  const placeholder = $('runTabPlaceholder');
  placeholder.hidden = true;
  if (runTab !== 'simple') stopJoystick();
  updateControls();
  updateAutoUi();
});

const joystickEl = $('joystick');
joystickEl.addEventListener('pointerdown', startJoystick);
joystickEl.addEventListener('pointermove', (event) => {
  if (joy.active) setJoystickFromEvent(event);
});
joystickEl.addEventListener('pointerup', stopJoystick);
joystickEl.addEventListener('pointercancel', stopJoystick);
joystickEl.addEventListener('lostpointercapture', () => {
  if (joy.active) stopJoystick();
});

$('routeSelect').addEventListener('change', () => {
  if (!routeData) return;
  routeData.lineDefaultIndex = $('routeSelect').selectedIndex;
  renderRoute(routeData, true);
  refreshGuideSelection();
});

$('guideSelect').addEventListener('change', () => {
  selectGuideGroup($('guideSelect').value);
});

$('guideAdd').addEventListener('click', createGuideGroup);

$('runMode').addEventListener('change', () => {
  if (tab === 'home' && step === 2) refreshRoute(true);
});

$('guideDelete').addEventListener('click', deleteGuideGroup);

$('autoToggleBtn').addEventListener('click', async () => {
  try {
    if (autorunRunning()) await stopAuto('自动跑已停止');
    else await startAuto();
  } catch (e) {
    notice(e.message, 'err');
  }
});
for (const id of ['autoPaceMin', 'autoPaceSec', 'autoJitter', 'autoStopEvery', 'autoStopDuration', 'autoOffsetRange']) $(id).addEventListener('input', applyAutoSettings);
for (const id of ['autoExternalForce', 'autoInternalForce']) $(id).addEventListener('input', applyAutoForces);
$('autoLoop').addEventListener('change', applyAutoSettings);
for (const id of ['sensorPushEnabled', 'sensorPushAccEnabled', 'sensorPushGyroEnabled', 'sensorPushAccClockMean', 'sensorPushGyroClockMean']) {
  $(id).addEventListener('input', updateSensorPushRateWarn);
  $(id).addEventListener('change', updateSensorPushRateWarn);
}
updateSensorPushRateWarn();

document.addEventListener('input', (event) => {
  const target = event.target;
  if (!target) return;
  if (target.id === 'ua-paste') {
    fillUaFields(parseWechatUa(target.value), (key) => 'ua-' + key);
    updateUaPreview();
    return;
  }
  if (target.id === 'deviceUaInput') {
    fillUaFields(parseWechatUa(target.value), deviceFieldId);
    updateDeviceUaPreview();
    return;
  }
  if (UA_FIELDS.some(([key]) => target.id === 'ua-' + key)) {
    updateUaPreview();
    return;
  }
  if (UA_FIELDS.some(([key]) => target.id === deviceFieldId(key))) {
    updateDeviceUaPreview();
  }
});

document.addEventListener('change', async (event) => {
  const target = event.target;
  if (!target || !target.matches) return;
  if (target.matches('[data-face-checks]')) {
    for (const el of document.querySelectorAll('[data-face-checks]')) el.checked = target.checked;
    return;
  }
  if (target.id === 'muteGps' || target.id === 'muteSensors') {
    const enabled = !target.checked;
    const body = target.id === 'muteGps'
      ? { gps: { enabled } }
      : { accelerometer: { enabled }, gyroscope: { enabled } };
    try {
      const result = await api('/api/shell/sensor-push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (target.id === 'muteGps') $('sensorPushGpsEnabled').checked = enabled;
      else {
        $('sensorPushAccEnabled').checked = enabled;
        $('sensorPushGyroEnabled').checked = enabled;
      }
      savePhonePart('sensorPush', result.sensorPush);
      renderState(result);
      notice('传感器推送开关已更新', 'ok');
    } catch (e) {
      notice(e.message, 'err');
    }
  }
});

$('autoRefresh').addEventListener('change', () => {
  if ($('autoRefresh').checked) load(true);
});

$('refreshBtn').addEventListener('click', () => load(true, true));

$('mapToolbar').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-map-tool]');
  if (!btn || btn.disabled) return;
  mapTool = btn.dataset.mapTool;
  updateMapToolbar();
});

$('mapFollowBtn').addEventListener('click', () => {
  mapFollow = !mapFollow;
  updateMapToolbar();
  if (mapFollow && mapView && mapLoc) mapView.setView([mapLoc.lat, mapLoc.lng], mapView.getZoom());
});

const GRAB_HINTS = {
  NO_PROCESS: '未找到微信小程序进程：请先打开微信并进入「龙猫体育锻炼」小程序，保持窗口开着，再试一次',
  NO_PERMISSION: '读取微信进程内存被拒绝。请在终端临时执行 sudo sysctl kernel.yama.ptrace_scope=0 后重试，完成后改回 1',
  NO_TOKEN: '微信进程里没找到 token：请在小程序里点开任意页面触发一次请求后重试，并保持窗口开着',
  SCAN_FAILED: '扫描失败',
  UNSUPPORTED: '当前平台不支持内存扫描（仅 Windows 与 Linux），请手动粘贴 token',
};

$('grabTokenBtn').addEventListener('click', async () => {
  if (grabBusy || !shellConnected) return;
  grabBusy = true;
  const btn = $('grabTokenBtn');
  const label = btn.textContent;
  btn.textContent = '扫描中...';
  updateControls();
  try {
    const scan = await api('/api/token-scan', { method: 'POST' });
    if (scan.error) {
      throw new Error((GRAB_HINTS[scan.error] || '扫描失败') + (scan.error === 'SCAN_FAILED' && scan.detail ? '：' + scan.detail : ''));
    }
    if (!Array.isArray(scan.tokens) || !scan.tokens.length) throw new Error('没有扫描到 token');
    $('token').value = scan.tokens[0];
    notice(`已填入 token（共 ${scan.tokens.length} 个候选），确认后点击“登录”`, 'ok');
  } catch (e) {
    notice(e.message, 'err');
  } finally {
    grabBusy = false;
    btn.textContent = label;
    updateControls();
  }
});

$('simLoginBtn').addEventListener('click', async () => {
  const btn = $('simLoginBtn');
  btn.disabled = true;
  try {
    if (!config.backend) throw new Error('还没有配置仿真后端地址');
    if (!shellSvc || (!shellSvc.running && !shellSvc.local)) throw new Error('无法启动 shell');
    if (!backendSvc || (!backendSvc.running && !backendSvc.local)) throw new Error('无法启动仿真后端');
    if (!backendSvc.running) await api('/api/services/backend/start', { method: 'POST' });
    if (!shellSvc.running) await api('/api/services/shell/start', { method: 'POST' });
    await load(true);
    $('baseUrl').value = config.backend;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    $('token').value = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const details = document.querySelector('#page-home details.more');
    if (details) details.open = true;
    notice('已填入仿真后端地址和随机 token，请点击“登录”', 'ok');
    showStep(1);
  } catch (e) {
    notice(e.message, 'err');
    await refreshServices();
  } finally {
    updateControls();
  }
});

$('backendClear').addEventListener('click', async () => {
  try {
    await api('/api/backend/requests', { method: 'DELETE' });
    await load(true);
  } catch (e) {
    notice(e.message, 'err');
  }
});

$('backendExport').addEventListener('click', async () => {
  try {
    const data = await api('/api/backend/requests');
    downloadJson('backend-inbound-' + exportStamp() + '.json', data);
  } catch (e) {
    notice(e.message, 'err');
  }
});

$('backendRefresh').addEventListener('click', async () => {
  await refreshBackend();
});

$('backendReset').addEventListener('click', async () => {
  const message = (runActive || runPaused) ? '当前正在跑步，重置后端状态会让本次跑步无法提交，继续？' : '重置仿真后端状态？';
  if (!confirm(message)) return;
  try {
    await api('/api/backend/state', { method: 'DELETE' });
    await load(true);
    notice('后端状态已重置', 'ok');
  } catch (e) {
    notice(e.message, 'err');
  }
});

$('eventClear').addEventListener('click', async () => {
  try {
    await api('/api/shell/events', { method: 'DELETE' });
    lastEvents = '';
    mpPrompts = [];
    mpKeys.clear();
    renderMpMessages();
    await refreshEvents();
    notice('动作记录已清空', 'ok');
  } catch (e) {
    notice(e.message, 'err');
  }
});

$('outboundClear').addEventListener('click', async () => {
  try {
    await api('/api/shell/requests', { method: 'DELETE' });
    lastRequests = '';
    openKeys.clear();
    await refreshRequests();
    notice('出站请求已清空', 'ok');
  } catch (e) {
    notice(e.message, 'err');
  }
});

$('outboundExport').addEventListener('click', async () => {
  try {
    const data = await api('/api/shell/requests');
    downloadJson('shell-outbound-' + exportStamp() + '.json', data);
  } catch (e) {
    notice(e.message, 'err');
  }
});

$('mpMessages').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-mp-close]');
  if (!btn) return;
  mpPrompts = mpPrompts.filter((p) => p.key !== btn.dataset.mpClose);
  renderMpMessages();
});

$('notice').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-notice-close]');
  if (!btn) return;
  notices = notices.filter((p) => p.key !== btn.dataset.noticeClose);
  renderNotices();
});

$('outboundRequests').addEventListener('click', (event) => {
  const summary = event.target.closest('summary');
  if (!summary) return;
  const details = summary.parentElement;
  const key = details && details.dataset.key;
  if (!key) return;
  requestAnimationFrame(() => {
    if (details.open) openKeys.add(key);
    else openKeys.delete(key);
  });
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});

window.addEventListener('resize', () => {
  requestAnimationFrame(drawSensorCharts);
  layoutMini();
});
setInterval(idleNoiseTick, 100);
setInterval(renderNotices, 500);

async function init() {
  savedPhone = readSavedPhone();
  updateDeviceUaPreview();
  try {
    config = await api('/api/config');
    $('baseUrl').placeholder = '可选，覆盖 shell 当前后端';
  } catch (e) {}
  showTab('home');
  showStep(0);
  await load(true, true);
  setInterval(() => load(), 1000);
}

init();

const $ = (id) => document.getElementById(id);
const RUN_TYPES = { 0: '阳光跑任务', 2: '自由跑', 3: '自助耐力跑' };

let lastState = '';
let lastRequests = '';
let lastBackend = '';
let lastServices = '';
let config = {};
let loading = false;
let noticeTimer = 0;
const openKeys = new Set();

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mono = (v) => `<code>${esc(v)}</code>`;
const badge = (text, kind) => `<span class="badge ${kind || ''}">${esc(text)}</span>`;
const kv = (rows) => '<dl class="kv">' + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('') + '</dl>';

function num(id) {
  const v = $(id).value.trim();
  return v === '' ? undefined : Number(v);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { data = { error: text || 'HTTP ' + res.status }; }
  if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
  return data;
}

function notice(text, kind) {
  const el = $('notice');
  el.textContent = text;
  el.className = 'notice ' + (kind || 'ok');
  el.hidden = false;
  clearTimeout(noticeTimer);
  if (kind !== 'err') noticeTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

function setConn(ok, detail) {
  const dot = $('conn');
  dot.className = 'dot ' + (ok ? 'ok' : 'bad');
  $('connText').textContent = ok ? '已连接' : '无法连接 shell';
  $('connText').title = detail || '';
}

function fmtTime(ts) {
  if (!ts) return '--:--:--';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

function stateHtml(s) {
  const u = s.userInfo || {};
  const who = [u.studentName, u.snCode, u.schoolName].filter(Boolean).map(esc).join(' / ') || '<span class="muted">未登录</span>';
  const r = s.run;
  const runBadges = r
    ? [
        badge(r.active ? '运行中' : '未运行', r.active ? 'ok' : 'muted'),
        r.stopping ? badge('提交中', 'warn') : '',
        r.finished ? badge('已结束', 'info') : '',
      ].join('')
    : '';
  const runHtml = r
    ? runBadges + kv([
        ['任务', esc(r.task || '无')],
        ['runType', esc((r.runType ?? '-') + (RUN_TYPES[r.runType] ? ' ' + RUN_TYPES[r.runType] : ''))],
        ['motion', esc(r.motion_status)],
        ['距离', mono(r.distance_data)],
        ['时间', mono(r.time_data)],
        ['速度', mono(r.speed_data)],
        ['fitDegree', esc(r.fitDegree)],
        ['scantronId', esc(r.scantronId || '无')],
        ['路线', r.routeReady ? badge(r.routeCount + ' 条', 'ok') : badge('未就绪', 'muted')],
      ])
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
      ['定位', loc.latitude !== undefined ? mono(`${coord(loc.latitude, 6)}, ${coord(loc.longitude, 6)}`) : '<span class="muted">无</span>'],
      ['定位参数', `<span class="muted">精度 ${esc(loc.accuracy ?? '-')} m / 速度 ${esc(loc.speed ?? '-')} m/s / 海拔 ${esc(loc.altitude ?? '-')}</span>`],
      ['加速度', vec(acc)],
      ['陀螺仪', vec(gyr)],
      ['摄像头', cam.ready ? badge('已就绪', 'ok') + ` <span class="muted">base64 长度 ${esc(cam.bytes)}</span>` : badge('无照片', 'muted')],
    ])}`;
}

function requestsHtml(requests) {
  const list = requests.slice(-100).reverse();
  if (!list.length) return '<p class="muted">暂无请求</p>';
  return list.map((req) => {
    const key = `${req.at}|${req.method}|${req.url}`;
    const ok = req.status >= 200 && req.status < 300;
    const payload = JSON.stringify({ ...(req.error ? { error: req.error } : {}), ...(req.data !== undefined ? { data: req.data } : {}) }, null, 2);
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

function renderState(state) {
  const sig = JSON.stringify(state);
  if (sig === lastState) return;
  lastState = sig;
  $('status').innerHTML = stateHtml(state);
  $('rawState').textContent = JSON.stringify(state, null, 2);
}

function renderRequests(requests) {
  const sig = JSON.stringify(requests);
  if (sig === lastRequests) return;
  lastRequests = sig;
  $('reqCount').textContent = requests.length + ' 条';
  $('requests').innerHTML = requestsHtml(requests);
}

function backendHtml(requests) {
  const list = requests.slice(-100).reverse();
  if (!list.length) return '<p class="muted">暂无数据</p>';
  return list.map((req) => {
    const payload = JSON.stringify({ headers: req.headers, body: req.body }, null, 2);
    return `<details class="req">
      <summary>
        <span class="t">${esc(fmtTime(req.at))}</span>
        <span class="m">${esc(req.method)}</span>
        <span class="u">${esc(req.url)}</span>
      </summary>
      <pre>${esc(payload)}</pre>
    </details>`;
  }).join('');
}

async function refreshBackend() {
  const url = config.backend || '';
  $('backendUrl').textContent = url;
  $('backendUrl').title = url;
  try {
    const data = await api('/api/backend/requests');
    const requests = data.requests || [];
    $('backendCount').textContent = requests.length + ' 条';
    const sig = JSON.stringify(requests);
    if (sig === lastBackend) return;
    lastBackend = sig;
    $('backendRequests').innerHTML = backendHtml(requests);
  } catch (e) {
    lastBackend = '';
    $('backendCount').textContent = '不可用';
    $('backendRequests').innerHTML = `<p class="muted">无法连接仿真后端: ${esc(e.message)}</p>`;
  }
}

function servicesHtml(services) {
  return ['shell', 'backend'].map((key) => {
    const s = services[key];
    if (!s) return '';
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
  }).join('');
}

function renderServices(services) {
  const sig = JSON.stringify(services);
  if (sig === lastServices) return;
  lastServices = sig;
  $('services').innerHTML = servicesHtml(services) || '<p class="muted">没有服务信息</p>';
}

async function refreshServices() {
  try {
    const data = await api('/api/services');
    renderServices(data.services || {});
  } catch (e) {
    lastServices = '';
    $('services').innerHTML = `<p class="muted">无法读取服务状态: ${esc(e.message)}</p>`;
  }
}

async function refreshState() {
  const state = await api('/api/shell/state');
  renderState(state);
  setConn(true);
}

async function refreshRequests() {
  const data = await api('/api/shell/requests');
  renderRequests(data.requests || []);
}

async function load(force) {
  if (loading) return;
  if (!force && (!($('autoRefresh').checked) || document.hidden)) return;
  loading = true;
  try {
    await Promise.all([refreshState(), refreshRequests(), refreshBackend(), refreshServices()]);
  } catch (e) {
    setConn(false, e.message);
  } finally {
    loading = false;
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

async function runAction(action) {
  if (action === 'token') {
    const token = $('token').value.trim();
    if (!token) throw new Error('token 不能为空');
    const body = { token };
    const baseUrl = $('baseUrl').value.trim();
    const schoolCode = $('schoolCode').value.trim();
    if (baseUrl) body.baseUrl = baseUrl;
    if (schoolCode) body.schoolCode = schoolCode;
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
  if (action === 'run') {
    const body = {
      runType: Number($('runType').value),
      faceChecks: $('faceChecks').checked,
      offsiteGuard: $('offsiteGuard').checked,
    };
    return { path: '/run', body, done: '跑步已开始' };
  }
  if (action === 'stopRun') {
    if (!confirm('结束跑步并提交成绩？')) return null;
    return { path: '/run/stop', done: '已结束并提交' };
  }
  throw new Error('未知操作: ' + action);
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

  setBusy(btn, true);
  try {
    const result = await api('/api/shell' + spec.path, {
      method: spec.method || 'POST',
      headers: spec.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: spec.body !== undefined ? JSON.stringify(spec.body) : undefined,
    });
    renderState(result);
    setConn(true);
    notice(spec.done, 'ok');
    await load(true);
  } catch (e) {
    notice(e.message, 'err');
    setConn(false, e.message);
  } finally {
    setBusy(btn, false);
  }
});

document.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-op][data-service]');
  if (!btn || btn.disabled) return;
  const { op, service } = btn.dataset;
  btn.disabled = true;
  try {
    await api(`/api/services/${service}/${op}`, { method: 'POST' });
    notice((op === 'start' ? '已启动 ' : '已停止 ') + service, 'ok');
    await load(true);
  } catch (e) {
    notice(e.message, 'err');
    await refreshServices();
  } finally {
    btn.disabled = false;
  }
});

$('requests').addEventListener('click', (event) => {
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

$('autoRefresh').addEventListener('change', () => {
  if ($('autoRefresh').checked) load(true);
});

$('refreshBtn').addEventListener('click', () => load(true));

$('useBackend').addEventListener('click', () => {
  if (!config.backend) return notice('还没有配置仿真后端地址', 'err');
  $('baseUrl').value = config.backend;
  notice('已填入仿真后端地址', 'ok');
});

$('backendClear').addEventListener('click', async () => {
  try {
    await api('/api/backend/requests', { method: 'DELETE' });
    await load(true);
  } catch (e) {
    notice(e.message, 'err');
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});

async function init() {
  try {
    config = await api('/api/config');
    $('shellUrl').textContent = config.shell;
    $('shellUrl').title = config.shell;
    $('baseUrl').placeholder = '可选，学校后端或仿真后端';
  } catch (e) {}
  await load(true);
  setInterval(() => load(), 1000);
}

init();

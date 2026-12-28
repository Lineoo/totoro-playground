// 自测：启动 mock 后端和 phone server，全程走 API 跑完一次提交
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const MOCK = 'http://127.0.0.1:18080';
const PHONE = 'http://127.0.0.1:18081';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ROUTE = [];
for (let i = 0; i <= 10; i++) ROUTE.push({ latitude: 32.0 + i * 0.00005, longitude: 118.0 });

async function api(method, pathname, body) {
  const res = await fetch(PHONE + pathname, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(method + ' ' + pathname + ': ' + (data.error || res.status));
  return data;
}

async function waitServer(url) {
  for (let i = 0; i < 50; i++) {
    try { await fetch(url); return; } catch (e) { await sleep(100); }
  }
  throw new Error('服务没有启动: ' + url);
}

function haversine(a, b) {
  const R = 6371000;
  const toRad = (x) => x * Math.PI / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

async function main() {
  const mock = spawn(process.execPath, [path.join(__dirname, 'mock-server.js')], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const phone = spawn(process.execPath, [path.join(root, 'index.js'), '--port', '18081', '--base-url', MOCK, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
  const stop = () => { mock.kill(); phone.kill(); };
  process.on('SIGINT', () => { stop(); process.exit(130); });
  try {
    await waitServer(MOCK + '/');
    await waitServer(PHONE + '/_debug/state');

    let state = await api('POST', '/token', { token: 'test-token' });
    if (!state.userInfo || state.userInfo.snCode !== 'mock001') throw new Error('token 登录态异常');

    state = await api('POST', '/accelerometer', { x: 0.1, y: 0.2, z: 9.8 });
    if (!state.accelerometer) throw new Error('加速度计状态没有保存');
    state = await api('POST', '/gyroscope', { x: 0, y: 0, z: 0.01 });
    if (!state.gyroscope) throw new Error('陀螺仪状态没有保存');
    state = await api('POST', '/camera', { base64: Buffer.from('fake-jpeg').toString('base64') });
    if (!state.camera.ready) throw new Error('摄像头状态没有保存');

    await api('POST', '/location', ROUTE[0]);
    state = await api('POST', '/run', { runType: 0 });
    if (!state.run || !state.run.active) throw new Error('跑步没有开始');

    let prev = ROUTE[0];
    for (let i = 1; i < ROUTE.length; i++) {
      const p = ROUTE[i];
      await sleep(Math.max(200, Math.round(haversine(prev, p) / 3 * 1000)));
      await api('POST', '/location', p);
      prev = p;
    }

    state = await api('POST', '/run/stop');
    if (!state.submission || !state.submission.main || !state.submission.main.ok) {
      throw new Error('主成绩提交失败: ' + JSON.stringify(state.submission));
    }
    console.log('自测通过: 距离 ' + state.run.distance_data + 'km, 主成绩 ' + JSON.stringify(state.submission.main));
  } finally {
    stop();
  }
}

main().catch((e) => {
  console.error('自测失败:', e.message);
  process.exitCode = 1;
});

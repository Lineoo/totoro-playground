// 自测入口：启动 mock server，再用示例轨迹跑一次完整流程
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const server = spawn(process.execPath, [path.join(__dirname, 'mock-server.js')], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
let started = false;

server.stdout.on('data', (buf) => {
  process.stdout.write('[mock] ' + buf);
  if (!started && String(buf).includes('mock server on')) {
    started = true;
    const child = spawn(process.execPath, [
      path.join(root, 'index.js'),
      '--token', 'test-token',
      '--track', path.join(root, 'tracks/sample-track.txt'),
      '--base-url', 'http://127.0.0.1:18080',
      '--speed', '3',
      ...process.argv.slice(2),
    ], { cwd: root, stdio: 'inherit' });
    child.on('exit', (code) => {
      server.kill();
      process.exit(code || 0);
    });
  }
});
process.on('SIGINT', () => { server.kill(); process.exit(130); });

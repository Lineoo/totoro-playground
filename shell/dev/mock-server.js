// 壳子自测用的模拟后端，复用 remote/ 的实现。启动：node dev/mock-server.js
const { createServer } = require('../../remote');

const server = createServer({ log: true });
server.listen(18080, '127.0.0.1', () => console.log('mock server on http://127.0.0.1:18080'));

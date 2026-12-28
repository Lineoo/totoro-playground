// 仅用于本地自测壳子，不连接真实服务。启动：node dev/mock-server.js
const http = require('http');

const ROUTE = [];
for (let i = 0; i <= 10; i++) {
  ROUTE.push({ latitude: 32.0000 + i * 0.00005, longitude: 118.0000 });
}

function task() {
  return {
    id: 'task-mock', paperId: 'task-mock', taskId: 'task-mock', name: 'Mock 测试任务',
    mileage: 0.05, minTime: 10, maxTime: 600,
    startDate: '2020-01-01', endDate: '2099-12-31', runTimeRuleList: [],
    offsetRange: 100, faceFlag: '0', fitDegree: 0.6,
    runPointList: [
      { pointId: 'route-mock', name: 'Mock 路线', pointList: ROUTE },
    ],
  };
}

function reply(res, body, status) {
  res.writeHead(status || 200, { 'content-type': 'application/json;charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const path = req.url.split('?')[0];
    console.log(req.method, path);
    if (path === '/wxapi/platform/active/getSunRunSchoolList') {
      return reply(res, { body: [{ schoolCode: '99999', schoolName: 'Mock 大学', domainUrl: 'http://127.0.0.1:18080' }] });
    }
    if (path === '/wxxcx/platform/serverlist/GetStudentInfoByToken') {
      return reply(res, { code: 0, obj: { snCode: 'mock001', studentName: 'Mock 学生', schoolCode: '99999', schoolCampusCode: '1', schoolName: 'Mock 大学' } });
    }
    if (path === '/wxxcx/platform/camera/currentTimeMillis') return reply(res, { status: '00', body: Date.now() });
    if (path === '/wxxcx/platform/sunrunFace/selectSunRunStartConfiguration') {
      return reply(res, { status: '00', body: { sunrunPointShowOff: '0', sunrunStartFace: '0', sunrunPointRandom: '0', freeRunOff: '0' } });
    }
    if (path === '/wxxcx/endurance/getHomeSummary') return reply(res, { status: '00', body: { enduranceRunEnable: '1', freeRunOff: '0' } });
    if (path === '/wxxcx/sunrun/getSunrunPaper') return reply(res, { status: '00', code: 0, getSunrunPaperResponseList: [task()] });
    if (path === '/wxxcx/platform/camera/getCameraConfig') return reply(res, { status: '00', body: { flag: false, allCount: 0 }, data: [] });
    if (path === '/wxxcx/platform/sunrunFace/selectSunRunRandomConfiguration') {
      return reply(res, { status: '00', body: { startDistance: 200, checkDistance: 230, offsetDistance: 30 } });
    }
    if (path === '/wxxcx/platform/sunrunFace/startUpNote') return reply(res, { status: '00' });
    if (path === '/wxxcx/sunrun/getRunBegin') {
      return reply(res, { code: 0, scantronId: 'mock-scantron-1', allCount: 0, nullCount: 0, alreadyCount: 0, cameraExist: '0', warnFlag: '0', warnType: '0' });
    }
    if (path === '/wxxcx/sunrun/getRunPointList' || path === '/wxxcx/sunrun/getRunPointListAbnormal') {
      return reply(res, { status: '00', code: 0, allCount: 0, alreadyCount: 0, nullCount: 0, abnormalPointType: 0 });
    }
    if (path === '/wxxcx/platform/sunrunFace/selectFaceMiddleStatus') return reply(res, { status: '00', body: '0' });
    if (path === '/wxxcx/platform/sunrunFace/faceMiddleStart') return reply(res, { status: '00' });
    if (path === '/wxxcx/platform/sunrunFace/checkFaceMiddleSunRun') return reply(res, { status: '00' });
    if (path === '/wxxcx/platform/sunrunFace/checkFaceStartSunRun') return reply(res, { status: '00' });
    if (path === '/wxxcx/sunrun/sunRunExercises') return reply(res, { status: '00', code: 0 });
    if (path === '/wxxcx/platform/recrecord/sunRunExercisesDetail') return reply(res, { status: '00', code: 0 });
    if (path === '/wxxcx/platform/serverlist/getAppFrontPage') return reply(res, { code: 0, obj: {} });
    if (path === '/wxxcx/sunrun/getSunrunPaperList') return reply(res, { status: '00', body: [task()] });
    return reply(res, { status: '00', code: 0, msg: 'mock: ' + path });
  });
});

server.listen(18080, '127.0.0.1', () => console.log('mock server on http://127.0.0.1:18080'));

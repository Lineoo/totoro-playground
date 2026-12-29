# 咱聊贝壳 #

这个壳子是一个常驻的模拟手机服务器：内部持有一台“手机”的状态（微信运行时、小程序页面栈和组件、登录态、GPS、传感器、摄像头照片），外部通过 HTTP API 修改这些状态并观察运行结果。

它直接加载 `../app` 里的原始小程序页面逻辑和模板，运行页面栈、组件、事件和微信 API 模拟；shell 不画界面，只把渲染树和原生 UI 状态交给 client 显示。小程序侧模拟了哪些微信能力见 [docs/shell.md](../docs/shell.md)。

## 环境

- Node.js 18 或更高
- 无第三方依赖

## 启动

```sh
cd shell
node index.js
```

默认监听 `http://127.0.0.1:18081`。

```text
--port <port>       监听端口，默认 18081
--host <host>       监听地址，默认 127.0.0.1
--base-url <url>    指定初始学校后端并固定，POST /token 不会根据学生信息自动切换；请求体里的 baseUrl 仍可覆盖
--verbose           输出请求明细
```

默认后端是 `https://wxxcx.xtotoro.com`。`--base-url` 不传时，token 登录拿到的学生信息里如果带了学校后端，会自动切换；登录请求里显式传 `baseUrl` 会覆盖启动时的 `--base-url` 并重新固定；`schoolCode` 会在未给 `baseUrl` 时用于查询学校列表。

## API

请求和响应都是 JSON。所有修改类接口成功时返回最新手机状态，失败返回 `{ "error": "..." }` 和对应的 4xx/5xx。

### 状态

- `GET /state` 读取手机当前状态
- `GET /events` 读取小程序对手机状态的动作记录（读取 GPS、传感器、相机、弹窗提示等，最多保留 500 条）
- `DELETE /events` 清空动作记录
- `GET /requests` 读取 shell 发给后端的出站请求记录（最多保留 500 条）
- `DELETE /requests` 清空出站请求记录
- `GET /view` 读取当前页面的渲染树、页面配置和原生 UI 状态
- `POST /event` 回传页面事件（tap、input、touch 等）
- `POST /modal` 回答当前弹窗
- `POST /tabbar` 切换 tab
- `POST /back` 返回上一页
- `POST /pull-refresh` 触发当前页下拉刷新
- `POST /device` 修改模拟手机的 `brand`、`model`、`system`、`buildId`、`xweb`、`mmwebSdk`、`mmwebId`，UA 会随之更新

`/state` 大致结构：

```json
{
  "baseUrl": "https://wxxcx.xtotoro.com",
  "token": "当前 token",
  "userInfo": {},
  "device": { "brand": "Xiaomi", "model": "Xiaomi 14", "system": "Android 14", "buildId": "UKQ1.230804.001" },
  "userAgent": "Mozilla/5.0 (Linux; Android 14; Xiaomi 14 Build/UKQ1.230804.001; wv) ...",
  "location": { "latitude": 0, "longitude": 0, "accuracy": 10, "speed": 0, "altitude": 0 },
  "accelerometer": { "x": 0.1, "y": 0.2, "z": 9.8 },
  "gyroscope": { "x": 0, "y": 0, "z": 0.01 },
  "camera": { "ready": false, "bytes": 0 },
  "run": {
    "active": false,
    "runType": 0,
    "motion_status": 0,
    "distance_data": "0.00",
    "time_data": "00:00:00",
    "speed_data": "0'00\"",
    "fitDegree": 0,
    "scantronId": "",
    "routeReady": false,
    "routeCount": 0,
    "task": null,
    "finished": false,
    "stopping": false
  },
  "submission": { "main": null, "detail": null },
  "storageKeys": ["token", "userInfo", "..."]
}
```

### 操作

```sh
# 1. 设置 token 并拉取学生信息（也可以直接给 userInfo 跳过请求）
curl -X POST localhost:18081/token \
  -H 'content-type: application/json' \
  -d '{"token":"你的 token"}'

# 学校使用独立后端时
curl -X POST localhost:18081/token \
  -H 'content-type: application/json' \
  -d '{"token":"...","baseUrl":"https://your-school-domain"}'

# 也可以只给学校代码，让壳子查学校列表
curl -X POST localhost:18081/token \
  -H 'content-type: application/json' \
  -d '{"token":"...","schoolCode":"10300"}'

# 2. 设置 GPS（每次调用都会触发页面的定位回调）
curl -X POST localhost:18081/location \
  -H 'content-type: application/json' \
  -d '{"latitude":32.00000,"longitude":118.00000,"accuracy":10,"speed":3}'

# 3. 开跑前获取任务和路线（按当前 GPS 选最近路线）
curl localhost:18081/route

# 4. 设置传感器（触发 onAccelerometerChange / onGyroscopeChange）
curl -X POST localhost:18081/accelerometer -H 'content-type: application/json' -d '{"x":0.1,"y":0.2,"z":9.8}'
curl -X POST localhost:18081/gyroscope -H 'content-type: application/json' -d '{"x":0,"y":0,"z":0.01}'

# 5. 设置摄像头照片，下一次 takePhoto 会返回它
curl -X POST localhost:18081/camera -H 'content-type: application/json' -d '{"path":"/path/to/face.jpg"}'
# 或直接给 base64
curl -X POST localhost:18081/camera -H 'content-type: application/json' -d '{"base64":"..."}'
# 清空
curl -X DELETE localhost:18081/camera

# 6. 开始跑步（可选 runType: 0 阳光跑任务、2 自由跑、3 自助耐力跑；lineId 指定路线）
curl -X POST localhost:18081/run -H 'content-type: application/json' -d '{"runType":0,"lineId":"route-mock"}'

# 7. 结束并提交
curl -X POST localhost:18081/run/stop

# 退出登录（清空 token 和学生信息）
curl -X POST localhost:18081/logout
```

其他选项：

- `POST /run` 的 `faceChecks: true` 保留原始人脸检查（默认跳过；壳子没有真实相机，需要在页面请求拍照前用 `/camera` 提供照片）。
- `POST /run` 的 `offsiteGuard: false` 关闭离场自动暂停/终止保护（默认保留）。
- `POST /location` 的 `speed`、`accuracy`、`altitude` 都可省略。

## 它怎么工作

1. `lib/miniapp.js` 加载 `../app/app-service.js` 和 `../app/app-wxss.js`，捕获 `App`/`Page`/`Component`，维护页面栈、组件实例、事件和页面渲染树。
2. `lib/phone.js` 持有设备状态和 `wx` 运行时；`POST /token` 用 token 调 `GetStudentInfoByToken` 拿 `snCode`、学校信息，写入模拟存储并打开发首页。
3. `POST /location` 更新 GPS 状态，并派发给已注册的定位回调；跑步期间 shell 每秒把当前 GPS 状态补推给页面，避免定位超时。传感器同理，跑步期间每秒补发带轻微噪声的数据。
4. `lib/wx.js` 模拟小程序侧的微信 API，具体清单和状态见 [docs/shell.md](../docs/shell.md)。摄像头照片来自 `/camera`。
5. `GET /route` 创建或重载跑步页并等待任务和路线就绪，返回任务、路线列表和当前选中的路线下标；`POST /run` 在此基础上调原页面的 `startRun`，`POST /run/stop` 调原页面的 `stopRun`。
6. client 的“小程序”页签通过 `GET /view` 读取渲染树和 UI 状态，通过 `/event`、`/modal`、`/tabbar`、`/back`、`/pull-refresh` 回传操作。

## 默认行为里做的适配

- **默认跳过客户端人脸检查**：原页面会打开摄像头拍照。默认把起跑人脸、随机中途人脸、终点人脸、手机打卡的入口绕过；服务端如果强制人脸，成绩仍可能被判定无效。`/camera` 和 `faceChecks: true` 可以把这条路径留给外部驱动。
- **登录状态由 API 注入**：主流程不依赖登录页，`POST /token` 成功后自动打开首页。登录页未纳入复原范围。
- **弹窗**：client 的“小程序”页签打开过以后，`showModal` 会等待界面响应；只通过 HTTP API 驱动、没有打开界面时，保持原来的无人值守处理（默认确认，`重试提交`、`去打卡`、`去核验`、`去制证` 按取消）。

## 已知限制

- 不实现 `app.js` 的跨进程离线队列：`RunInfo-*` 只存在本次进程内存里，不会在下次启动自动重试历史失败成绩。
- 传感器不会自动采样，只有调用 API 时才会产生事件；原始逻辑仍会创建 `motionAnalyzer` 并上传遥测摘要，但采样点为空。如果学校严格要求传感器特征，这次成绩可能不达标。
- 设备信息默认是 `Xiaomi 14 / Android 14 / 微信 8.0.50`，UA 带有 `XWEB`、`MMWEBSDK`、`MMWEBID` 字段，`MMWEBID` 默认随机生成；可通过 `POST /device` 修改，UA 和 `getSystemInfoSync` 会同步更新。
- 不会自动 `wx.login` 刷新 token。token 过期会在 `POST /token` 阶段直接报错。
- shell 不画界面，由 client 按渲染树显示；不会播放音频。摄像头只提供照片文件，不做真实采集。
- 登录页、学号绑定和分包页面未纳入主流程；进入未加载的分包页面会导航失败。地图为简化显示，没有真实瓦片和手势。
- 壳子直接调用 `stopRun`，绕过 UI 的“未达里程/结束确认”，但服务端仍会按自己的规则判定。
- 离场保护默认保留；如果注入的坐标不是学校路线，可能触发离场暂停或终止，可用 `offsiteGuard: false` 关闭。
- 服务默认只监听本机，没有鉴权；对外暴露前自行处理网络和访问控制。

## 常见报错

- `GetStudentInfoByToken 失败`：token 失效、不是该学校后端的 token，或 baseUrl 不对。
- `没有拿到可用路线/任务`：当前没有任务、不在任务日期内，或学校后端不对。
- `未能进入跑步状态`：冒号后会带页面最后一次弹窗内容，例如起点离路线太远；也可看前面的 `[modal]` 日志。常见是未到任务时间、起点离路线太远、`startUpNote` 或 `getRunBegin` 被服务端拒绝。跑步前先设置一个在路线附近的 GPS。
- 主成绩 `ok=false`：看 `/state` 里的 `submission`，必要时加 `--verbose`。
- `没有这个接口`：检查方法和路径。

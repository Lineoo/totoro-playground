# API 目录 #

## 环境模拟：咱聊贝壳 shell

shell 默认监听 `http://127.0.0.1:18081`。

- 成功：`200`；`/event`、`/modal`、`/tabbar`、`/back`、`/pull-refresh` 返回最新 `/view` 快照，`PUT /autorun/path`、`POST /map` 返回 `{ ok: true }`，其余写操作返回最新手机状态（同 `GET /state`）
- 失败：`{ "error": "..." }`，状态码 `400` 参数或状态错误、`404` 没有该接口、`409` 已经在跑步、`502` 上游请求失败

### GET `/state`

返回当前手机状态。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `baseUrl` | string | 当前学校后端 |
| `token` | string | 当前 token |
| `userInfo` | object \| null | 学生信息 |
| `device` | object | 模拟设备，含 `brand`、`model`、`system`、`buildId` 等 |
| `deviceDefault` | boolean | 是否仍在使用 shell 内置的默认设备特征，`POST /device` 后为 `false` |
| `userAgent` | string | 当前请求使用的 UA，由 `device` 生成 |
| `location` | object | GPS，含 `latitude`、`longitude`、`accuracy`、`speed`、`altitude` |
| `accelerometer` | object | 最近一次加速度 `{ x, y, z }`，默认 `{ x: 0.1, y: 0.2, z: 9.8 }` |
| `gyroscope` | object | 最近一次陀螺仪 `{ x, y, z }`，默认 `{ x: 0, y: 0, z: 0.01 }` |
| `camera` | object | `{ ready, bytes }`，`bytes` 是照片 base64 长度 |
| `run` | object \| null | 跑步页状态，还没加载跑步页时为 `null` |
| `submission` | object | `{ main, detail }`，每项为 `null` 或 `{ http, ok, code, status, msg }` |
| `storageKeys` | string[] | 模拟存储里的键名 |
| `sensorPush` | object | 传感器推送配置 `{ enabled, gps, accelerometer, gyroscope }`，默认启用 |
| `instance` | string | shell 实例标识，重启后变化 |
| `revision` | number | 状态版本号，单调递增，用于丢弃乱序返回的旧状态 |
| `autorun` | object | shell 内的自动跑状态，包含配置、运行状态和实际轨迹，见下文 |

`autorun` 字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `running` | boolean | 自动跑是否运行 |
| `message` | string | 停止原因或提示 |
| `config` | object | `{ paceSec, jitter, stopEvery, stopDuration, loop, offsetRange }` |
| `path` | array | 自动跑实际经过的轨迹 `[[latitude, longitude], ...]`，约每秒记录一点，关闭 GPS 时仍记录 |
| `latitude`、`longitude` | number | 当前生成的位置 |
| `altitude` | number | 当前模拟海拔，随里程平滑变化，以启动时的 GPS 海拔为基准 |
| `speed`、`currentPace`、`averagePace` | number \| null | 当前速度与配速，单位 m/s、秒/公里 |
| `traveled`、`elapsed` | number | 里程（米）与耗时（秒） |
| `routeS`、`routeLength` | number | 跟随路线进度与长度 |
| `mode` | string | `follow` 沿路线或 `join` 正在回到路线 |
| `stopped`、`stopRemaining` | boolean、number | 是否处于突发停顿及剩余秒数 |
| `loop` | boolean | 到终点后是否循环 |
| `offset` | object | 当前相对路线的随机偏移 `{ x, y }`，单位米，x 向东、y 向北 |

`run` 字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `active` | boolean | 是否正在跑步 |
| `paused` | boolean | 是否处于暂停状态（包括离场自动暂停） |
| `offsitePaused` | boolean | 是否因离场而暂停 |
| `offsiteStatus` | string | 离场状态，如 `paused`、`returned`、`ending` |
| `offsiteTitle` | string | 离场暂停标题 |
| `offsiteMessage` | string | 离场暂停提示 |
| `offsiteDistance` | number \| undefined | 距离路线的距离 |
| `offsitePauseRemainText` | string | 离场暂停倒计时文本，如 `02:00` |
| `runType` | number | 0 阳光跑任务、2 自由跑、3 自助耐力跑 |
| `motion_status` | number | 原始页面的运动状态 |
| `distance_data` | string | 距离 |
| `time_data` | string | 时间 |
| `speed_data` | string | 速度 |
| `fitDegree` | number | 适配度 |
| `scantronId` | string | 本次跑步编号 |
| `routeReady` | boolean | 路线是否就绪 |
| `routeCount` | number | 路线数量 |
| `task` | string \| null | 任务名 |
| `mileage` | number \| string \| undefined | 任务要求里程 |
| `finished` | boolean | 是否已结束 |
| `stopping` | boolean | 是否正在结束或提交 |

### GET `/events`

返回小程序对手机状态的动作记录，最多保留 500 条：

```json
{
  "events": [
    { "at": 1767000000000, "type": "gps", "label": "读取 GPS", "detail": "32.000000, 118.000000" },
    { "at": 1767000001000, "type": "prompt", "label": "弹窗提示", "detail": "提示 - 当前位置距离路线..." }
  ]
}
```

`type` 为 `gps`、`sensor`、`camera`、`prompt`、`device`、`storage` 之一。记录包括 `getLocation`、定位监听、传感器监听、拍照、弹窗、轻提示、读取设备信息、清空存储等动作。

### DELETE `/events`

清空动作记录，返回 `{ "events": [] }`。

### GET `/notifications`

返回 shell 发给 client 的通知，最多保留 500 条：

```json
{
  "notifications": [
    { "at": 1767000000000, "type": "route", "label": "切换到首页", "detail": "pages/index/index" }
  ]
}
```

登录成功后切换到首页、打开跑步页等 shell 主动改变页面状态的操作会记录在这里，和 `/events` 的小程序动作记录分开。

### DELETE `/notifications`

清空通知，返回 `{ "notifications": [] }`。

### GET `/requests`

返回 shell 发给学校后端的出站请求记录，最多保留 500 条：

```json
{
  "outbound": [
    { "url": "...", "method": "POST", "at": 1767000000000, "status": 200, "data": {} }
  ]
}
```

请求失败时没有 `status`，改为 `error` 字符串。

### DELETE `/requests`

清空出站请求记录，返回 `{ "outbound": [] }`。

### POST `/token`

设置 token，拉取学生信息并写入模拟存储。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | string | 是 | 可带 `Bearer ` 前缀 |
| `baseUrl` | string | 否 | 指定学校后端；填后端仿真地址即可让 shell 请求仿真 |
| `schoolCode` | string | 否 | 未给 `baseUrl` 时用它查学校列表，可覆盖 shell 当前后端 |
| `userInfo` | object | 否 | 直接提供学生信息，跳过 `GetStudentInfoByToken` 请求 |

`baseUrl` 解析顺序：

1. 请求体里的 `baseUrl`：直接使用。
2. 请求体没给 `baseUrl` 但给了 `schoolCode`：用学校列表查出学校后端。
3. 都没给：使用 shell 当前后端（默认地址或上一次登录给定的地址）。

token 失效或学校后端不对会在这里报错。

### POST `/device`

修改模拟手机的设备信息，并据此重新生成 UA。至少提供其中一个字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `brand` | string | 品牌 |
| `model` | string | 型号 |
| `system` | string | 系统版本，如 `Android 14` |
| `platform` | string | 平台，如 `android`、`ios` |
| `buildId` | string | 系统 Build 号 |
| `chromeVersion` | string | Chrome 内核版本 |
| `xweb` | string | XWEB 版本号 |
| `mmwebSdk` | string | MMWEBSDK 版本号 |
| `mmwebId` | string | MMWEBID 编号，默认自动生成四位数 |
| `wechatVersion` | string | 微信版本号 |
| `wechatBuild` | string | 微信 Build 号 |
| `wechatHex` | string | 微信 build 十六进制标识 |
| `arch` | string | 架构，如 `arm64` |
| `abi` | string | ABI，如 `arm64` |
| `language` | string | 系统语言，如 `zh_CN` |
| `netType` | string | 网络类型，如 `WIFI`、`4G`、`5G` |

成功返回最新手机状态（同 `GET /state`），其中 `device` 和 `userAgent` 为更新后的值，`deviceDefault` 变为 `false`。空值返回 `400`。

### POST `/logout`

退出登录，清空模拟存储里的 token、学生信息和学校信息。不用请求体，返回最新状态。正在跑步时返回 `409`。

### POST `/location`

设置 shell 的 GPS 基准状态，不会立刻触发页面定位回调。数据是否以及何时推送给小程序由 `POST /sensor-push` 的 GPS 时钟控制。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `latitude` | number | 是 | -90 到 90 |
| `longitude` | number | 是 | -180 到 180 |
| `accuracy` | number | 否 | 默认 10 |
| `speed` | number | 否 | 默认 0 |
| `altitude` | number | 否 | 默认 0 |

### GET `/route`

加载原始跑步页的任务和路线（不开跑），按当前 GPS 选择最近的路线。不在跑步时每次调用都会重新加载路线页；正在跑步时只读返回当前跑步页的路线快照，不切换页面。可选查询参数 `runType`：默认 `0` 阳光跑任务，可选 `2` 自由跑、`3` 自助耐力跑，跑步中忽略。

成功返回：

```json
{
  "runType": 0,
  "task": { "id": "task-mock", "name": "Mock 测试任务", "mileage": 0.05, "fitDegree": 0.6 },
  "lineDefaultIndex": 0,
  "taskDefaultIndex": 0,
  "routes": [
    {
      "id": "route-mock",
      "name": "Mock 路线",
      "taskId": "task-mock",
      "allCount": 0,
      "points": [[32, 118], [32.00005, 118]]
    }
  ]
}
```

`lineDefaultIndex` 是当前选中的路线下标。未登录返回 `400`，没有可用路线或任务返回 `502`。

### GET `/view`

返回当前页面的渲染树、页面配置和原生 UI 状态，供 client 绘制。不触发页面逻辑，返回值已去掉函数、循环引用等无法序列化的成员。client 打开这个接口后，shell 的 `showModal` 会改为等待界面响应；只通过 HTTP API 驱动时保持无人值守弹窗处理。

`/token` 成功后会打开发首页；`/route` 和 `/run` 会切到跑步页。未登录或没有页面时返回 `path: null`、`tree: null`。

```json
{
  "path": "pages/run/index",
  "page": {
    "route": "pages/run/index",
    "window": { "navigationStyle": "custom" },
    "nav": { "title": "校园阳光跑", "frontColor": "#000000", "backgroundColor": "#fff" },
    "canGoBack": false
  },
  "tree": {
    "tag": "wx-page",
    "children": [
      { "tag": "wx-view", "attr": { "class": "container" }, "nid": 2, "children": ["..."] }
    ]
  },
  "styles": ["pages/run/index", "miniprogram/miniprogram_npm/vantNew/popup/index"],
  "ui": {
    "modal": null,
    "toast": null,
    "loading": null,
    "tabBar": { "visible": true, "selected": 1, "list": [] },
    "pullRefreshing": false,
    "mapViews": {}
  },
  "location": { "latitude": 32, "longitude": 118 },
  "revision": 12,
  "error": null,
  "loginSkipped": false
}
```

| 字段 | 说明 |
| --- | --- |
| `tree` | 元素节点有 `tag`、`attr`、`nid`，组件节点还有 `comp: true`；文本是字符串。事件绑定不放进树，按 `nid` 存在 shell 内部 |
| `styles` | 当前页面和用到的组件路径，client 用来调用 `__wxAppCode__[路径 + '.wxss']` 注入样式 |
| `ui.modal` | 有待回答的原生弹窗，带 `id` 和 `title/content/showCancel/cancelText/confirmText` |
| `ui.tabBar` | 原生 tabbar 状态和配置（图标是 base64） |
| `ui.mapViews` | `createMapContext` 写入的地图视图状态，按地图 `id` 索引；`seq` 和 `latitude`/`longitude`/`includePoints`/`padding` 是待执行的视图命令，`view` 是 client 回报的实际视野 `{ latitude, longitude, scale, region? }` |
| `location` | 当前定位 `{ latitude, longitude }`，没有定位时为 `null` |
| `revision` | 每次渲染或 UI 状态变化递增 |

### POST `/map`

client 上报地图组件的实际视野，供 `getCenterLocation`、`getRegion`、`getScale` 返回当前视角。小程序页面里的地图通常会在初始化、拖动或缩放结束后自动上报。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 否 | 地图 `id`，默认 `map` |
| `latitude` | number | 是 | 地图中心纬度 |
| `longitude` | number | 是 | 地图中心经度 |
| `scale` | number | 是 | 缩放级别，3-20 |
| `region` | object | 否 | 视野范围 `{ southwest, northeast }`，每项含 `latitude`、`longitude` |
| `path` | string | 否 | 上报时的页面路径；和当前页面不一致时忽略 |

成功返回 `{ "ok": true }`。

### POST `/event`

回传页面事件。`path` 是从目标节点到祖先的 `nid` 列表，shell 按顺序处理冒泡，遇到 `catch` 停止。

```json
{ "type": "tap", "path": [27, 25, 24, 23, 2], "detail": {} }
```

返回最新的 `/view` 快照。支持 `tap`、`longpress`、`input`、`change`、`confirm`、`touchstart`、`touchmove`、`touchend`、`touchcancel`、`focus`、`blur`、`transitionend`；触摸事件可带 `touches` 和 `changedTouches`。

### POST `/modal`

回答当前弹窗。

```json
{ "id": 1, "confirm": true }
```

`id` 必须和 `ui.modal.id` 一致；`confirm` 为 `false` 表示取消。返回 `{ "ok": true, ...view }`，并触发 `showModal` 的 success/complete 回调或 Promise。

### POST `/tabbar`

切换 tab，`index` 是 `ui.tabBar.list` 里当前页面对应的下标。

```json
{ "index": 1 }
```

返回最新的 `/view` 快照。

### POST `/back`

返回上一页，可带 `delta`。

```json
{ "delta": 1 }
```

返回最新的 `/view` 快照。

### POST `/pull-refresh`

触发当前页的 `onPullDownRefresh`，并把 `ui.pullRefreshing` 置为 `true`，页面调用 `wx.stopPullDownRefresh` 后清零。返回最新的 `/view` 快照。

### POST `/accelerometer` `/gyroscope`

设置加速度计或陀螺仪的基准状态，不会立刻触发对应回调。数据由 `POST /sensor-push` 的独立时钟推送给小程序。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `x` | number | 是 | |
| `y` | number | 是 | |
| `z` | number | 是 | |
| `timestamp` | number | 否 | |

### POST `/sensor-push`

配置传感器推送。`/location`、`/accelerometer`、`/gyroscope` 只更新 shell 的基准状态，小程序收到的数据统一由这里的独立时钟推送；推送时按配置叠加噪声。每次修改都会重启定时器。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `enabled` | boolean | 否 | 传感器推送总开关，默认 `true` |
| `gps` | object | 否 | GPS 推送配置，见下文 |
| `gps.enabled` | boolean | 否 | 是否推送 GPS，默认 `true` |
| `gps.clock.mean` | number | 否 | GPS 时钟均值，毫秒，20-60000，默认 1000 |
| `gps.clock.noise` | number | 否 | GPS 时钟噪声，毫秒，0-60000，间隔在均值 ± 噪声内均匀随机，默认 0 |
| `gps.positionNoise` | number | 否 | GPS 位置噪声半径，米，0-1000；大于 0 时推送位置总会偏离基准位置，默认 0 |
| `gps.accuracyNoise` | number | 否 | GPS 精度噪声幅度，米，0-1000；噪声均匀分布，默认 0 |
| `gps.speedNoise` | number | 否 | GPS 速度噪声幅度，m/s，0-1000；噪声均匀分布，结果不小于 0，默认 0 |
| `gps.altitudeNoise` | number | 否 | GPS 海拔噪声幅度，米，0-1000；噪声均匀分布，默认 0 |
| `accelerometer` | object | 否 | 加速度计配置 `{ enabled, clock, noise }`，字段含义同上，默认启用、均值 1000、噪声 0 |
| `gyroscope` | object | 否 | 陀螺仪配置 `{ enabled, clock, noise }`，字段含义同上，默认启用、均值 1000、噪声 0 |

至少提供其中一个字段。`accelerometer.noise` 和 `gyroscope.noise` 分别是三轴叠加的噪声幅度。成功返回最新手机状态（同 `GET /state`）。

### POST `/autorun`

配置并控制 shell 内的自动跑。可在浏览器关闭后继续运行，轨迹和状态通过 `GET /state` 的 `autorun` 字段读取。shell 不读取也不决定路线，启动和更新路径都由 client 提供。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | string | 否 | `start` 开始、`stop` 停止 |
| `path` | array | start 时必填 | 跟随路径 `[[latitude, longitude], ...]` |
| `paceSec` | number | 否 | 目标配速，秒/公里，120-1200 |
| `jitter` | number | 否 | 配速随机波动比例，0-0.25 |
| `stopEvery` | number | 否 | 突发停顿平均间隔，秒，0 表示关闭 |
| `stopDuration` | number | 否 | 停顿时长基准值，实际在 0.5-1.5 倍之间随机 |
| `loop` | boolean | 否 | 到终点后循环跟随 |
| `offsetRange` | number | 否 | 自动跑位置相对路线的随机平滑偏移半径，米，0-500，默认 3 |

启动需要已经处于跑步状态并携带 `path`。只传配置字段时更新配置，运行中立即生效并保留到下一次启动。成功返回最新手机状态。

引导点、Snake 变形和路径计算由 client 负责，shell 只跟随 client 提供的最终路径。

启用 `offsetRange` 后，自动跑在每个 tick 让位置相对路线做有界平滑随机漂移，偏移量始终不超过该半径；跑动时连续变化，停顿时保持。

### PUT `/autorun/path`

替换当前自动跑的跟随路径，需要自动跑正在运行。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | array | 是 | 新的跟随路径 `[[latitude, longitude], ...]` |

成功返回 `{ "ok": true }`。

### POST `/camera`

设置下一次拍照返回的照片，`base64` 和 `path` 至少给一个。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `base64` | string | 否 | 照片 base64，不带 data URL 前缀 |
| `path` | string | 否 | 本机照片路径，由 shell 读取 |

### DELETE `/camera`

清空照片。

### POST `/scan`

设置下一次 `wx.scanCode` 返回的扫码结果。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `result` | string | 是 | 二维码内容 |

成功返回最新手机状态。未设置时 `wx.scanCode` 调用失败。

### DELETE `/scan`

清空扫码结果。

### POST `/run`

开始跑步。需要先设置 token 和学生信息。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `runType` | number | 否 | 默认 0，可选 0、2、3 |
| `lineId` | string | 否 | 指定路线 `pointId`，省略时用当前定位最近的路线；自由跑忽略 |
| `faceChecks` | boolean | 否 | 默认 `false`，跳过页面的人脸检查 |
| `offsiteGuard` | boolean | 否 | 默认 `true`，保留离场暂停/终止保护 |

成功返回开始后的状态；已经在跑步返回 `409`。会等待任务和路线加载，拿不到路线或未能进入跑步状态时返回 `502`，错误信息里会带上页面最后一次弹窗内容。

### POST `/run/stop`

结束当前跑步并提交成绩，不需要请求体。返回最新状态，结果见 `submission.main` 和 `submission.detail`。

## 后端仿真：充能面包 backend

后端仿真默认监听 `http://127.0.0.1:18080`。它不限制请求路径和方法，会记录收到的请求，并维护跑步会话、按路径返回模拟响应。

未列出的路径统一返回：

```json
{ "status": "00", "code": 0, "msg": "backend: <路径>" }
```

除调试 API 外，接口接受任意方法，通常使用 `POST` 和 JSON 请求体。多数响应同时带 `status` 和 `code`，成功时为 `status: "00"`、`code: 0`。只有成绩提交接口校验 token；token 可来自 `Authorization: Bearer <token>` 或请求体 `token`。

所有固定数据定义在 `backend/data.json`

### POST `/wxapi/platform/active/getSunRunSchoolList`

返回 `{ "body": [{ "schoolCode": "99999", "schoolName": "Mock 大学", "domainUrl": "<当前请求的 origin>" }] }`。

### POST `/wxxcx/platform/serverlist/GetStudentInfoByToken`

返回固定学生 `{ "code": 0, "obj": { ... } }`。

### POST `/wxxcx/platform/serverlist/getLesseeServerByNewDecode`

返回 `{ "code": 0, "status": "00", "token": "mock-token-<n>", "schoolBaseUrl": "<当前请求的 origin>" }`。

### POST `/wxxcx/sunrun/getSunRunFirstConfiguration`

返回 `{ "status": "00", "code": 0, "obj": { "studentNameLoginType": 1 } }`。

### POST `/wxxcx/platform/serverlist/getAppFrontPage`

返回首页数据，含 `todayTotalKm`、`todayCalorie`、`sunRunInfoVo`、`freeRunInfoVo`、`mornSignData`。

### POST `/wxxcx/platform/mornSign/getMornSignPaper`

返回一个可打卡的早操任务，含 `signPointList`（`taskId`、`pointId`、`pointName`、`latitude`、`longitude`、`qrCode`）、`offsetRange`、`startTime`、`endTime`、`dayNeedSignCount`、`dayCompSignCount`、`records`。

### POST `/wxxcx/platform/note/selectSunRunNote`

返回 `{ "status": "00", "code": 0, "body": [] }`。

### POST `/wxxcx/endurance/getHomeSummary`

返回 `{ "status": "00", "code": 0, "body": { "enduranceRunEnable": "1", "freeRunOff": "0", "academicYearCode": "2026-2027", "yearBest": null } }`。

### POST `/wxxcx/sunrun/getSunrunPaper`

返回 `{ "status": "00", "code": 0, "getSunrunPaperResponseList": [task] }`。`task` 含 `id`、`paperId`、`taskId`、`name`、`mileage`、`minTime`、`maxTime`、`startDate`、`endDate`、`runTimeRuleList`、`offsetRange`、`faceFlag`、`fitDegree`、`runPointList`；路线含 `taskId`、`pointId`、`pointName`、`latitude`、`longitude`、`allCount`、`pointList`。

### POST `/wxxcx/sunrun/getSunrunPaperList`

返回 `{ "status": "00", "code": 0, "body": [task], "sunrunTaskList": [task] }`。

### POST `/wxxcx/sunrun/getRunBegin`

请求 `runType`（0 阳光跑任务、1 自由跑、2 自助耐力跑）、`paperId`、`lineId`、`version`、`phoneInfo`。任务跑和耐力跑要求 `paperId` 等于任务 `id`，`lineId` 是任务 `runPointList` 里的任一 `pointId`。

每次调用创建会话并返回：

```json
{
  "status": "00",
  "code": 0,
  "scantronId": "mock-scantron-1",
  "allCount": 0,
  "nullCount": 0,
  "alreadyCount": 0,
  "cameraExist": "0",
  "warnFlag": "0",
  "warnType": "0"
}
```

`runType` 不合法、任务不存在或路线不存在时返回 `status: "01"`、`code: 1` 和 `msg`。

### POST `/wxxcx/sunrun/getRunPointList`

需要 `scantronId` 对应的会话。返回 `{ "status": "00", "code": 0, "allCount": 0, "alreadyCount": 0, "nullCount": 0, "abnormalPointType": 0 }`。

### POST `/wxxcx/sunrun/getRunPointListAbnormal`

响应同 `getRunPointList`。

### POST `/wxxcx/sunrun/checkisshoujidaka`

返回 `{ "status": "00", "code": 0, "isOpen": false }`。

### POST `/wxxcx/sunrun/submitshoujidaka`

返回 `{ "status": "00", "code": 0 }`。

### POST `/wxxcx/platform/camera/currentTimeMillis`

返回 `{ "status": "00", "code": 0, "body": <毫秒时间戳> }`。

### POST `/wxxcx/platform/sunrunFace/selectSunRunStartConfiguration`

返回 `{ "status": "00", "body": { "sunrunPointShowOff": "0", "sunrunStartFace": "0", "sunrunPointRandom": "0", "freeRunOff": "0" } }`。

### POST `/wxxcx/platform/sunrunFace/selectSunRunRandomConfiguration`

返回 `{ "status": "00", "body": { "startDistance": 200, "checkDistance": 230, "offsetDistance": 30 } }`。

### POST `/wxxcx/platform/sunrunFace/startUpNote`

返回 `{ "status": "00", "code": 0 }`。

### POST `/wxxcx/platform/camera/getCameraConfig`

返回 `{ "status": "00", "body": { "flag": false, "allCount": 0 }, "data": [] }`。

### POST `/wxxcx/platform/camera/getCameraPolling`

返回 `{ "status": "00", "code": 0, "body": { "isPoint": true } }`。

### POST `/wxxcx/platform/sunrunFace/selectFaceMiddleStatus`

返回 `{ "status": "00", "body": "0" }`。

### POST `/wxxcx/platform/sunrunFace/faceMiddleStart`

返回 `{ "status": "00", "code": 0 }`。

### POST `/wxxcx/platform/sunrunFace/checkFaceMiddleSunRun`

返回 `{ "status": "00", "code": 0 }`。

### POST `/wxxcx/platform/sunrunFace/checkFaceStartSunRun`

返回 `{ "status": "00", "code": 0 }`。

### POST `/wxxcx/sunrun/sunRunExercises`

主成绩字段：`scantronId`、`stuNumber`、`schoolCode`、`runType`（接口类型 0 阳光跑任务、1 自由跑、2 自助耐力跑）、`km`、`usedTime`（`HH:MM:SS`）、`fitDegree`、`avgSpeed`、`steps`、`token`、`version`、`phoneInfo`、`evaluateDate`、`startTime`、`endTime`、`taskId`、`sunrunPathPointList`、`flag`；离场结束时可能额外带 `forceStop`、`stopReason`、`offsiteDistance`。

校验 token、`scantronId`、是否重复提交，以及 `runType`、`taskId`、`stuNumber`、`schoolCode` 和本次会话或学生是否一致。任务跑和耐力跑还要求 `km` 达到 0.05、`fitDegree` 达到 0.6，所有跑步要求 `usedTime` 大于 0 且不超过 600 分钟。成功返回 `{ "status": "00", "code": 0, "msg": "提交成功" }`；业务失败返回 HTTP 200 和 `{ "status": "01", "code": 1, "msg": "..." }`，成绩归属不一致时 `status` 为 `"-14"`。任务里的 `minTime` 目前不用于拦截。

### POST `/wxxcx/platform/recrecord/sunRunExercisesDetail`

字段：`scantronId`、`token`、`pointList`，以及可选的 `motionTelemetry`、`runType`、`forceStop`、`stopReason`、`offsiteDistance`。要求会话存在、主成绩已提交且未重复提交；任务跑和耐力跑至少有一个轨迹点。成功返回 `{ "status": "00", "code": 0, "msg": "提交成功" }`，失败格式同上。

### POST `/wxxcx/endurance/getScantronResult`

返回 `{ "status": "00", "code": 0, "body": { "paperName": "Mock 测试任务", "score": { "requiredPoints": 0, "alreadyPoints": 0 } } }`；会话已提交主成绩时 `alreadyPoints` 为 1。

### POST `/wxxcx/sunrun/getSunrunArch`

返回成绩汇总 `requireNumber`、`completedTimes`、`incompleteTimes`、`totalMileage` 和一条成绩 `data`。

### POST `/wxxcx/sunrun/selectSunRunDayScantronList`

返回 `{ "status": "00", "code": 0, "body": [] }`。

### POST `/wxxcx/sunrun/getTermList`

返回 `{ "status": "00", "code": 0, "termList": [{ "id": "term-mock", "name": "2026-2027 第一学期", "isActive": 1 }] }`。

### POST `/wxxcx/sunrun/getSchoolTerm`

返回 `{ "status": "00", "code": 0, "body": [], "obj": { "id": "term-mock", "name": "2026-2027 第一学期" } }`。

### POST `/wxxcx/sunrun/getSchoolMonthByTerm`

返回 `{ "status": "00", "code": 0, "monthList": [{ "monthId": "09", "monthName": "9月" }, ...] }`。

### 分包相关接口

- `POST /wxxcx/platform/mornSign/morningExercises`：返回 `{ "status": "00", "code": 0, "msg": "签到成功" }`。
- `POST /wxxcx/platform/mornSign/getMornSignArchDetail`：返回当月早操汇总和一条 `scoreList` 记录。
- `POST /wxxcx/sunrun/getOtherSportInfo`：返回 `body`，含 `enabled`、`status`、`submitCount`、`maxSubmitCount`、`dayLimit`、`sportDate`、`canSubmit`、`images`、`description` 等。
- `POST /wxxcx/sunrun/submitOtherSport`：返回 `{ "status": "00", "code": 0, "msg": "提交成功" }`。
- `POST /wxxcx/sunrun/getAppealList`：返回 `recordVos`，两条示例申诉，按请求的 `projectName` 过滤。
- `POST /wxxcx/sunrun/getAppealById`：返回一条申诉详情，含 `id`、`appealStatus`、`paperId`、`scantronId`、`paperName`、`appealDescription`、`remark` 等。
- `POST /wxxcx/sunrun/checkAppealLimit`：返回 `body: { isLimit: false, rejectCount: 0 }`。
- `POST /wxxcx/sunrun/submitAppeal`、`submitAppealNew`：返回申诉提交成功。
- `POST /wxxcx/platform/sunrunFace/getNoSunRunAppealConfig`、`appealSunRunFaceOn`：返回 `noSunRunAppeal: "0"`、`freeAppeal: "0"` 等申诉开关。
- `POST /wxxcx/platform/sunrunFace/checkFaceAppealSunRun`：返回 `status: "00"` 和模拟人脸 token。
- `POST /wxxcx/platform/sunrunFace/checkFace`：返回 `faceCodeEntityList`，包含一条通过的校验结果。
- `POST /wxxcx/platform/sunrunFace/checkFaceSave`：返回 `obj: { wearGlasses: 0 }`。
- `POST /wxxcx/endurance/getFailRecords`：返回 `body: []`。
- `GET /mock-upload.svg`：返回占位图片，供 `uploadFile` 模拟上传后的地址使用。

### GET `/_debug/state`

读取仿真状态。client 的“后端仿真”页用它渲染学生、任务和跑步会话。

```json
{
  "student": { "snCode": "mock001", "studentName": "Mock 学生", "schoolCode": "99999", "schoolCampusCode": "1", "schoolName": "Mock 大学" },
  "task": {
    "id": "task-mock", "name": "Mock 测试任务", "mileage": 0.05,
    "minTime": 10, "maxTime": 600, "fitDegree": 0.6,
    "routeId": "route-mock", "routeName": "Mock 路线", "routePointCount": 11
  },
  "runs": {
    "seq": 1, "total": 1, "mainSubmitted": 1, "detailSubmitted": 1,
    "sessions": [
      {
        "scantronId": "mock-scantron-1", "runType": 0, "apiRunType": "0",
        "taskId": "task-mock", "lineId": "route-mock", "createdAt": 1767000000000,
        "main": { "at": 1767000010000, "km": "0.06", "usedTime": "00:00:18", "fitDegree": "1.00" },
        "detail": { "at": 1767000010100, "pointCount": 11 }
      }
    ]
  }
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `student` | object | 固定学生信息 |
| `task` | object | 固定任务和路线摘要 |
| `runs.seq` | number | 已分配的 `scantronId` 序号 |
| `runs.total` | number | 当前会话数 |
| `runs.mainSubmitted` | number | 已提交主成绩的会话数 |
| `runs.detailSubmitted` | number | 已提交轨迹详情的会话数 |
| `runs.sessions` | array | 跑步会话，按创建顺序排列；`main`、`detail` 未提交时为 `null` |
| `runs.sessions[].runType` | number | 内部类型：0 阳光跑任务、2 自由跑、3 自助耐力跑 |
| `runs.sessions[].apiRunType` | string | 接口类型：0 阳光跑任务、1 自由跑、2 自助耐力跑 |

### DELETE `/_debug/state`

清空跑步会话，并把 `scantronId` 序号和 token 序号重置为 0，返回重置后的状态（同 `GET /_debug/state`）。其他方法返回 `405`。

### GET `/_debug/requests`

读取收到的请求，按到达顺序排列。

```json
{
  "inbound": [
    {
      "at": 1767000000000,
      "method": "POST",
      "url": "/wxxcx/sunrun/sunRunExercises",
      "headers": {
        "host": "127.0.0.1:18080",
        "content-type": "application/json",
        "authorization": "Bearer ..."
      },
      "body": { "scantronId": "...", "km": 1.5 },
      "response": {
        "status": 200,
        "body": { "status": "00", "code": 0 }
      }
    }
  ]
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `at` | number | 收到请求的毫秒时间戳 |
| `method` | string | HTTP 方法 |
| `url` | string | 请求路径，包含查询参数 |
| `headers` | object | 请求头，键名由 Node 转成小写 |
| `body` | any | 请求体，没有时为 `null` |
| `response` | object | 返回内容：`{ status, body }` |

### DELETE `/_debug/requests`

清空记录，返回 `{ "inbound": [] }`。其他方法返回 `405`。

## 遥控界面：天线猫猫 client

client 默认监听 `http://127.0.0.1:18082`。它托管网页，并转发接口。

```sh
cd client
node index.js --shell http://127.0.0.1:18081 --backend http://127.0.0.1:18080
```

`--shell` 是 shell 地址，`--backend` 是后端仿真地址，默认都是本机对应端口。

- `502`：连接 shell 或后端仿真失败，错误信息里带有目标地址
- `404`：网页路径不存在
- `405`、`413` 等：由被代理服务返回，client 原样转发

### GET `/` `/index.html` `/app.js` `/style.css`

返回静态网页资源。

### GET `/miniapp.html` `/miniapp.js` `/miniapp/template.js`

原始小程序页面的渲染入口。`/miniapp.html` 在网页左侧的悬浮面板里用 iframe 加载（按钮打开或收起），轮询 `GET /api/shell/view` 并按返回的渲染树绘制，把点击、输入、触摸、视频事件、弹窗、tabbar、返回和下拉刷新回传给 shell。`/miniapp/template.js` 返回 `app/app-wxss.js` 和各已解包分包 `page-frame.js` 的拼接结果（首次读取后缓存），页面用其中注册的 WXSS 函数按需注入当前页面和组件的样式。

页面栈、组件、事件和微信 API 都在 shell 运行；client 只负责显示。当前范围是首页、跑步、结算、设置、我的和已解包的分包页面；登录页和未解包的分包未纳入。地图由 client 用 Leaflet 按 `<map>` 组件属性绘制，街道图和卫星图瓦片来自高德，地图视野变化会回传 `POST /map`。

### GET `/icon/*` `/miniapp-assets/*`

返回 `../app` 里的静态资源，供原始页面里的本地图片等引用。

### GET `/api/config`

返回当前配置：

```json
{ "shell": "http://127.0.0.1:18081", "backend": "http://127.0.0.1:18080" }
```

网页用这个地址做“仿真登录”：会启动 `backend` 和 `shell`，把 `backend` 地址填入登录表单的 `baseUrl`、填入随机 token，由用户再点登录。

### POST `/api/token-scan`

只读扫描本机微信 WMPF 进程内存，返回形似 `WXXCX` + base64 的 token 候选。支持 Windows（PowerShell + Win32 API）与 Linux（`/proc/<pid>/mem`），且只接受本机请求。

```json
{ "tokens": ["WXXCX..."], "error": "", "detail": "", "processes": 1, "bytesRead": 9768704 }
```

| 字段 | 说明 |
| --- | --- |
| `error` | `""` 表示扫到候选；`NO_PROCESS` 没有微信小程序进程；`NO_PERMISSION` 读 `/proc/<pid>/mem` 被拒（仅 Linux，需临时 `sudo sysctl kernel.yama.ptrace_scope=0`）；`NO_TOKEN` 进程在但没有 token；`SCAN_FAILED` 其它失败；`UNSUPPORTED` 非 Windows/Linux |
| `tokens` | token 候选，最多 12 个；网页会逐个 POST 到 `/api/shell/token` 验证，取第一个有效候选 |
| `detail` | 失败细节 |
| `processes` | 找到的待扫描 WMPF 进程数 |
| `bytesRead` | 实际读取的字节数 |

### GET `/api/services`

返回 `shell` 和 `backend` 的运行状态：

```json
{
  "services": {
    "shell": { "name": "shell", "url": "http://127.0.0.1:18081", "local": true, "owned": true, "running": true, "pid": 12345, "error": null },
    "backend": { "name": "backend", "url": "http://127.0.0.1:18080", "local": true, "owned": false, "running": false, "pid": null, "error": null }
  }
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `name` | string | 服务名 |
| `url` | string | 配置的地址 |
| `local` | boolean | 是否是可管理的本机 HTTP 地址 |
| `owned` | boolean | 进程是否由 client 启动 |
| `running` | boolean | 是否在运行，综合进程存活和 HTTP 探测结果 |
| `pid` | number \| null | 子进程 PID，外部启动时为 `null` |
| `error` | string \| null | 最近一次错误，运行中时为 `null` |

只有 `local` 为 `true` 时才能启动。手动启动的外部服务 `owned=false`、`running=true`。

### POST `/api/services/<service>/start`

启动本机服务，`<service>` 为 `shell` 或 `backend`。等待服务可访问后返回 `{ "service": ..., "services": ... }`，其中 `service` 是刚操作的服务状态，`services` 是全部状态，字段同 `GET /api/services`。已在运行返回 `409`，地址不是可管理的本机 HTTP 地址返回 `400`，未知服务返回 `404`，启动失败或等待超时返回 `502`。启动失败时会清理刚拉起的进程。

### POST `/api/services/<service>/stop`

停止由 client 启动的服务，返回格式同 `POST /api/services/<service>/start`。服务由外部启动或本来就没有运行时也返回 `200`，且不会终止外部进程。

### `/api/shell/*`

请求 `http://127.0.0.1:18082/api/shell/<路径>` 会去掉 `/api/shell` 前缀，转发到 shell 的 `/<路径>`。例如：

```text
GET  /api/shell/state    -> GET  http://127.0.0.1:18081/state
GET  /api/shell/requests -> GET  http://127.0.0.1:18081/requests
POST /api/shell/token    -> POST http://127.0.0.1:18081/token
```

### `/api/backend/*`

请求 `http://127.0.0.1:18082/api/backend/<路径>` 会转发到后端的 `/_debug/<路径>`。例如：

```text
GET    /api/backend/requests -> GET    http://127.0.0.1:18080/_debug/requests
DELETE /api/backend/requests -> DELETE http://127.0.0.1:18080/_debug/requests
GET    /api/backend/state    -> GET    http://127.0.0.1:18080/_debug/state
DELETE /api/backend/state    -> DELETE http://127.0.0.1:18080/_debug/state
```

页面“仿真后端”面板通过这条接口读取状态和请求，重置状态也走这里。

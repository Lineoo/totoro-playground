# API 目录 #

## 环境模拟：咱聊贝壳 shell

shell 默认监听 `http://127.0.0.1:18081`。

- 成功：`200`，写操作返回最新手机状态（同 `GET /_debug/state`）
- 失败：`{ "error": "..." }`，状态码 `400` 参数或状态错误、`404` 没有该接口、`409` 已经在跑步、`502` 上游请求失败

### GET `/_debug/state`

返回当前手机状态。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `baseUrl` | string | 当前学校后端 |
| `token` | string | 当前 token |
| `userInfo` | object \| null | 学生信息 |
| `location` | object | GPS，含 `latitude`、`longitude`、`accuracy`、`speed`、`altitude` |
| `accelerometer` | object \| null | 最近一次加速度 `{ x, y, z }` |
| `gyroscope` | object \| null | 最近一次陀螺仪 `{ x, y, z }` |
| `camera` | object | `{ ready, bytes }`，`bytes` 是照片 base64 长度 |
| `run` | object \| null | 跑步页状态，还没加载跑步页时为 `null` |
| `submission` | object | `{ main, detail }`，每项为 `null` 或 `{ http, ok, code, status, msg }` |
| `storageKeys` | string[] | 模拟存储里的键名 |

`run` 字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `active` | boolean | 是否正在跑步 |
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
| `finished` | boolean | 是否已结束 |
| `stopping` | boolean | 是否正在结束或提交 |

### GET `/_debug/requests`

返回 shell 的两类网络请求记录，各最多 500 条：

- `outbound`：出站请求，即 shell（模拟小程序）发给后端的请求
- `inbound`：入站请求，即客户端发给 shell 的控制请求，不含 `/_debug/*` 调试接口

```json
{
  "outbound": [{ "url": "...", "method": "POST", "at": 1767000000000, "status": 200, "data": {} }],
  "inbound": [
    {
      "at": 1767000000000,
      "method": "POST",
      "url": "/location",
      "headers": { "host": "127.0.0.1:18081", "content-type": "application/json" },
      "body": { "latitude": 32, "longitude": 118 },
      "response": { "status": 200, "body": {} }
    }
  ]
}
```

出站请求失败时没有 `status`，改为 `error` 字符串。入站请求的 `response` 是 shell 返回的状态码和响应内容。`at` 是毫秒时间戳。

### POST `/token`

设置 token，拉取学生信息并写入模拟存储。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | string | 是 | 可带 `Bearer ` 前缀 |
| `baseUrl` | string | 否 | 固定学校后端，传入后不再自动切换；填后端仿真地址即可让 shell 请求仿真 |
| `schoolCode` | string | 否 | 未给 `baseUrl` 时用它查学校列表，可覆盖 shell 当前后端 |
| `userInfo` | object | 否 | 直接提供学生信息，跳过 `GetStudentInfoByToken` 请求 |

`baseUrl` 解析顺序：

1. 请求体里的 `baseUrl`：直接使用并覆盖 shell 启动时传入的 `--base-url`，同时固定后端，之后不再自动切换。
2. 请求体没给 `baseUrl` 但给了 `schoolCode`：用学校列表查出学校后端。
3. 都没给：使用 shell 当前后端（启动时 `--base-url` 或默认地址）。
4. 如果这次登录没有显式给 `baseUrl`，且 shell 未被 `--base-url` 固定，则会根据返回的学生信息里的 `schoolBaseUrl`、`domainUrl`、`baseUrl` 自动切换（即使第 2 步用了 `schoolCode` 也可能被覆盖）。

token 失效或学校后端不对会在这里报错。

### POST `/logout`

退出登录，清空模拟存储里的 token、学生信息和学校信息。不用请求体，返回最新状态。正在跑步时返回 `409`。

### POST `/location`

设置 GPS，并触发页面已注册的定位回调。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `latitude` | number | 是 | -90 到 90 |
| `longitude` | number | 是 | -180 到 180 |
| `accuracy` | number | 否 | 默认 10 |
| `speed` | number | 否 | 默认 0 |
| `altitude` | number | 否 | 默认 0 |

### POST `/accelerometer` `/gyroscope`

设置传感器数据，并触发对应回调。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `x` | number | 是 | |
| `y` | number | 是 | |
| `z` | number | 是 | |
| `timestamp` | number | 否 | |

### POST `/camera`

设置下一次拍照返回的照片，`base64` 和 `path` 至少给一个。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `base64` | string | 否 | 照片 base64，不带 data URL 前缀 |
| `path` | string | 否 | 本机照片路径，由 shell 读取 |

### DELETE `/camera`

清空照片。

### POST `/run`

开始跑步。需要先设置 token 和学生信息。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `runType` | number | 否 | 默认 0，可选 0、2、3 |
| `faceChecks` | boolean | 否 | 默认 `false`，跳过页面的人脸检查 |
| `offsiteGuard` | boolean | 否 | 默认 `true`，保留离场暂停/终止保护 |

成功返回开始后的状态；已经在跑步返回 `409`。会等待任务和路线加载，拿不到路线或未能进入跑步状态时返回 `502`。

### POST `/run/stop`

结束当前跑步并提交成绩，不需要请求体。返回最新状态，结果见 `submission.main` 和 `submission.detail`。

### *调用示例*

```sh
B=http://127.0.0.1:18081

curl -X POST $B/token -H 'content-type: application/json' -d '{"token":"你的 token"}'
curl -X POST $B/location -H 'content-type: application/json' -d '{"latitude":32.0,"longitude":118.0,"speed":3}'
curl -X POST $B/run -H 'content-type: application/json' -d '{"runType":0}'
# 逐点调用 /location 注入轨迹
curl -X POST $B/run/stop

curl $B/_debug/state
curl $B/_debug/requests
```

## 后端仿真：充能面包 backend

后端仿真默认监听 `http://127.0.0.1:18080`。它不限制请求路径和方法，会记录收到的请求，并根据路径返回固定模拟响应。

### `/*`

- 除调试 API 外，任意方法、任意路径都可以接收，不要求请求是 JSON。
- 请求体上限 20MB，超过返回 `413`。
- 请求记录保存在内存里，最多 500 条，满了丢弃最早的一条。
- `content-type` 含 `json` 且能解析时，请求体记录为对象；其他情况记录为字符串，没有请求体时为 `null`。
- 只记录业务请求，不记录调试 API 的访问。

当前只为跑通一次阳光跑返回最少数据：

- 学校列表、token 登录、首页数据
- 任务和路线、开跑 `getRunBegin`
- 人脸配置检查、摄像头配置
- 主成绩 `sunRunExercises` 和轨迹详情 `sunRunExercisesDetail`

学生信息、任务路线、`scantronId` 都是固定值。未列出的路径统一返回：

```json
{ "status": "00", "code": 0, "msg": "backend: <路径>" }
```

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

### *调用示例*

```sh
R=http://127.0.0.1:18080

curl $R/_debug/requests
curl -X DELETE $R/_debug/requests
```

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

### GET `/api/config`

返回当前配置：

```json
{ "shell": "http://127.0.0.1:18081", "backend": "http://127.0.0.1:18080" }
```

网页用这个地址做“仿真启动”：会启动 `backend`，并在启动 `shell` 时把 `backend` 作为 `--base-url` 传入，覆盖 shell 的学校后端。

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

### POST `/api/services/<service>>/start`

启动本机服务，`<service>` 为 `shell` 或 `backend`。启动 shell 时可在请求体传 `{ "baseUrl": "http://127.0.0.1:18080" }`，会作为 `--base-url` 传给 shell；backend 忽略该字段。等待服务可访问后返回 `{ "service": ..., "services": ... }`，其中 `service` 是刚操作的服务状态，`services` 是全部状态，字段同 `GET /api/services`。已在运行返回 `409`，地址不是可管理的本机 HTTP 地址返回 `400`，未知服务返回 `404`，启动失败或等待超时返回 `502`。启动失败时会清理刚拉起的进程。

### POST `/api/services/<service>/stop`

停止由 client 启动的服务，返回格式同 `POST /api/services/<service>/start`。服务由外部启动或本来就没有运行时也返回 `200`，且不会终止外部进程。

### `/api/shell/*`

请求 `http://127.0.0.1:18082/api/shell/<路径>` 会去掉 `/api/shell` 前缀，转发到 shell 的 `/<路径>`。例如：

```text
GET  /api/shell/_debug/state    -> GET  http://127.0.0.1:18081/_debug/state
POST /api/shell/token          -> POST http://127.0.0.1:18081/token
GET  /api/shell/_debug/requests -> GET  http://127.0.0.1:18081/_debug/requests
```

### `/api/backend/*`

请求 `http://127.0.0.1:18082/api/backend/<路径>` 会转发到后端的 `/_debug/<路径>`。例如：

```text
GET    /api/backend/requests -> GET    http://127.0.0.1:18080/_debug/requests
DELETE /api/backend/requests -> DELETE http://127.0.0.1:18080/_debug/requests
```

页面“仿真后端”面板读取的就是这条接口。

### *调用示例*

```sh
C=http://127.0.0.1:18082

curl $C/api/services
curl -X POST $C/api/services/backend/start
curl -X POST $C/api/services/shell/start
curl -X POST $C/api/services/shell/stop
```

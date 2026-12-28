# API 目录 #

## shell

shell 默认监听 `http://127.0.0.1:18081`。

- 成功：`200`，写操作返回最新手机状态（同 `GET /state`）
- 失败：`{ "error": "..." }`，状态码 `400` 参数或状态错误、`404` 没有该接口、`409` 已经在跑步、`502` 上游请求失败

### 读取

#### GET /state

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

#### GET /requests

返回 shell 发出的网络请求记录，按发生顺序排列，最多 500 条。

```json
{ "requests": [{ "url": "...", "method": "POST", "at": 1767000000000, "status": 200, "data": {} }] }
```

失败请求没有 `status`，改为 `error` 字符串。`at` 是毫秒时间戳。

### 操作

#### POST /token

设置 token，拉取学生信息并写入模拟存储。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | string | 是 | 可带 `Bearer ` 前缀 |
| `baseUrl` | string | 否 | 固定学校后端，传入后不再自动切换；填后端仿真地址即可让 shell 请求仿真 |
| `schoolCode` | string | 否 | 未给 `baseUrl` 且 shell 未固定后端时用它查学校列表 |
| `userInfo` | object | 否 | 直接提供学生信息，跳过 `GetStudentInfoByToken` 请求 |

token 失效或学校后端不对会在这里报错。

#### POST /location

设置 GPS，并触发页面已注册的定位回调。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `latitude` | number | 是 | -90 到 90 |
| `longitude` | number | 是 | -180 到 180 |
| `accuracy` | number | 否 | 默认 10 |
| `speed` | number | 否 | 默认 0 |
| `altitude` | number | 否 | 默认 0 |

#### POST /accelerometer、POST /gyroscope

设置传感器数据，并触发对应回调。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `x` | number | 是 | |
| `y` | number | 是 | |
| `z` | number | 是 | |
| `timestamp` | number | 否 | |

#### POST /camera

设置下一次拍照返回的照片，`base64` 和 `path` 至少给一个。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `base64` | string | 否 | 照片 base64，不带 data URL 前缀 |
| `path` | string | 否 | 本机照片路径，由 shell 读取 |

#### DELETE /camera

清空照片。

#### POST /run

开始跑步。需要先设置 token 和学生信息。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `runType` | number | 否 | 默认 0，可选 0、2、3 |
| `faceChecks` | boolean | 否 | 默认 `false`，跳过页面的人脸检查 |
| `offsiteGuard` | boolean | 否 | 默认 `true`，保留离场暂停/终止保护 |

成功返回开始后的状态；已经在跑步返回 `409`。会等待任务和路线加载，拿不到路线或未能进入跑步状态时返回 `502`。

#### POST /run/stop

结束当前跑步并提交成绩，不需要请求体。返回最新状态，结果见 `submission.main` 和 `submission.detail`。

### shell 直接调用示例

```sh
B=http://127.0.0.1:18081

curl -X POST $B/token -H 'content-type: application/json' -d '{"token":"你的 token"}'
curl -X POST $B/location -H 'content-type: application/json' -d '{"latitude":32.0,"longitude":118.0,"speed":3}'
curl -X POST $B/run -H 'content-type: application/json' -d '{"runType":0}'
# 逐点调用 /location 注入轨迹
curl -X POST $B/run/stop

curl $B/state
curl $B/requests
```

---

## 二、后端仿真

后端仿真默认监听 `http://127.0.0.1:18080`。它不限制请求路径和方法，会记录收到的请求，并根据路径返回固定模拟响应。

### 接收请求

- 除调试 API 外，任意方法、任意路径都可以接收，不要求请求是 JSON。
- 请求体上限 20MB，超过返回 `413`。
- 请求记录保存在内存里，最多 500 条，满了丢弃最早的一条。
- `content-type` 含 `json` 且能解析时，请求体记录为对象；其他情况记录为字符串，没有请求体时为 `null`。
- 只记录业务请求，不记录调试 API 的访问。

### GET /_debug/requests

读取收到的请求，按到达顺序排列。

```json
{
  "requests": [
    {
      "at": 1767000000000,
      "method": "POST",
      "url": "/wxxcx/sunrun/sunRunExercises",
      "headers": {
        "host": "127.0.0.1:18080",
        "content-type": "application/json",
        "authorization": "Bearer ..."
      },
      "body": { "scantronId": "...", "km": 1.5 }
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

### DELETE /_debug/requests

清空记录，返回 `{ "requests": [] }`。其他方法返回 `405`。

### 模拟响应

当前只为跑通一次阳光跑返回最少数据：

- 学校列表、token 登录、首页数据
- 任务和路线、开跑 `getRunBegin`
- 人脸配置检查、摄像头配置
- 主成绩 `sunRunExercises` 和轨迹详情 `sunRunExercisesDetail`

学生信息、任务路线、`scantronId` 都是固定值。未列出的路径统一返回：

```json
{ "status": "00", "code": 0, "msg": "remote: <路径>" }
```

### 调试 API 示例

```sh
R=http://127.0.0.1:18080

curl $R/_debug/requests
curl -X DELETE $R/_debug/requests
```

---

## 三、client

client 默认监听 `http://127.0.0.1:18082`。它托管网页，并转发接口。

```sh
cd client
node index.js --shell http://127.0.0.1:18081 --backend http://127.0.0.1:18080
```

`--shell` 是 shell 地址，`--backend` 是后端仿真地址，默认都是本机对应端口。

### GET /api/config

返回当前配置：

```json
{ "shell": "http://127.0.0.1:18081", "backend": "http://127.0.0.1:18080" }
```

网页用这个地址显示当前连接目标。登录态区域的“填入仿真后端”按钮会把 `backend` 填进 `POST /token` 的 `baseUrl`。

### /api/* 转发到 shell

请求 `http://127.0.0.1:18082/api/<路径>` 会去掉 `/api` 前缀，转发到 shell 的 `/<路径>`。例如：

```text
GET  /api/state    -> GET  http://127.0.0.1:18081/state
POST /api/token    -> POST http://127.0.0.1:18081/token
GET  /api/requests -> GET  http://127.0.0.1:18081/requests
```

`/api/backend/*` 不走这条规则，见下一节。

### /api/backend/* 转发到后端仿真

请求 `http://127.0.0.1:18082/api/backend/<路径>` 会转发到后端的 `/_debug/<路径>`。例如：

```text
GET    /api/backend/requests -> GET    http://127.0.0.1:18080/_debug/requests
DELETE /api/backend/requests -> DELETE http://127.0.0.1:18080/_debug/requests
```

页面“仿真后端”面板读取的就是这条接口。

### 网页静态文件

`GET /`、`/index.html`、`/app.js`、`/style.css` 返回网页资源。其他不是 `/api/` 开头的路径返回 `404`。

### 错误

- `502`：连接 shell 或后端仿真失败，错误信息里带有目标地址
- `404`：网页路径不存在
- `405`、`413` 等：由被代理服务返回，client 原样转发

---

## 最简联调流程

启动三个服务：

```sh
cd remote && node index.js
cd shell  && node index.js --base-url http://127.0.0.1:18080
cd client && node index.js
```

打开 `http://127.0.0.1:18082`：

1. 在“登录态”里填 token，点“填入仿真后端”，再点“设置登录态”。
2. 注入定位，开始跑步，逐点更新定位，结束后提交。
3. 在“请求记录”里看 shell 发出的请求。
4. 在“仿真后端”面板里看后端收到的请求和请求体。

也可以直接用 curl 操作 shell，再通过 client 看后端记录：

```sh
S=http://127.0.0.1:18081
C=http://127.0.0.1:18082

curl -X POST $S/token -H 'content-type: application/json' \
  -d '{"token":"任意","baseUrl":"http://127.0.0.1:18080"}'
curl $C/api/backend/requests
```

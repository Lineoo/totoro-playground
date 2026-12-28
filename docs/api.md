# API

shell 默认监听 `http://127.0.0.1:18081`，请求和响应都是 JSON。

- 成功：`200`，写操作返回最新手机状态（同 `GET /state`）
- 失败：`{ "error": "..." }`，状态码 `400` 参数或状态错误、`404` 没有该接口、`409` 已经在跑步、`502` 上游请求失败

client 网页不直接访问 shell，而是访问 `http://127.0.0.1:18082/api/*`，服务端去掉 `/api` 前缀后转发到 shell。`GET /api/config` 返回 `{ "shell": "http://127.0.0.1:18081" }`。

## 读取

### GET /state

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

### GET /requests

返回最近的网络请求记录，按发生顺序排列，最多 500 条。

```json
{ "requests": [{ "url": "...", "method": "POST", "at": 1767000000000, "status": 200, "data": {} }] }
```

失败请求没有 `status`，改为 `error` 字符串。`at` 是毫秒时间戳。

## 操作

### POST /token

设置 token，拉取学生信息并写入模拟存储。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | string | 是 | 可带 `Bearer ` 前缀 |
| `baseUrl` | string | 否 | 固定学校后端，传入后不再自动切换 |
| `schoolCode` | string | 否 | 未给 `baseUrl` 且 shell 未固定后端时用它查学校列表 |
| `userInfo` | object | 否 | 直接提供学生信息，跳过 `GetStudentInfoByToken` 请求 |

token 失效或学校后端不对会在这里报错。

### POST /location

设置 GPS，并触发页面已注册的定位回调。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `latitude` | number | 是 | -90 到 90 |
| `longitude` | number | 是 | -180 到 180 |
| `accuracy` | number | 否 | 默认 10 |
| `speed` | number | 否 | 默认 0 |
| `altitude` | number | 否 | 默认 0 |

### POST /accelerometer、POST /gyroscope

设置传感器数据，并触发对应回调。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `x` | number | 是 | |
| `y` | number | 是 | |
| `z` | number | 是 | |
| `timestamp` | number | 否 | |

### POST /camera

设置下一次拍照返回的照片，`base64` 和 `path` 至少给一个。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `base64` | string | 否 | 照片 base64，不带 data URL 前缀 |
| `path` | string | 否 | 本机照片路径，由 shell 读取 |

### DELETE /camera

清空照片。

### POST /run

开始跑步。需要先设置 token 和学生信息。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `runType` | number | 否 | 默认 0，可选 0、2、3 |
| `faceChecks` | boolean | 否 | 默认 `false`，跳过页面的人脸检查 |
| `offsiteGuard` | boolean | 否 | 默认 `true`，保留离场暂停/终止保护 |

成功返回开始后的状态；已经在跑步返回 `409`。会等待任务和路线加载，拿不到路线或未能进入跑步状态时返回 `502`。

### POST /run/stop

结束当前跑步并提交成绩，不需要请求体。返回最新状态，结果见 `submission.main` 和 `submission.detail`。

## 最简流程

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

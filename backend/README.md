# 充能面包 #

后端仿真。一个 HTTP 服务接收小程序（通过 shell）发来的请求，维护跑步会话并返回模拟响应，同时把收到的数据留在内存里供调试读取。

## 启动

```sh
cd backend
node index.js
```

默认监听 `http://127.0.0.1:18080`。

```text
--port <port>     监听端口，默认 18080
--host <host>     监听地址，默认 127.0.0.1
--quiet           不输出收到的请求
```

## 调试 API

- `GET /_debug/state`：读取仿真状态，返回学生、任务和跑步会话
- `DELETE /_debug/state`：清空跑步会话、scantronId 序号和 token 序号，返回重置后的状态
- `GET /_debug/requests`：读取收到的请求，返回 `{ inbound: [...] }`，按到达顺序排列，最多保留 500 条
- `DELETE /_debug/requests`：清空记录，返回 `{ inbound: [] }`

`/_debug/state` 的结构：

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

每条记录：

```json
{
  "at": 1767000000000,
  "method": "POST",
  "url": "/wxxcx/sunrun/sunRunExercises",
  "headers": { "authorization": "Bearer ...", "content-type": "application/json" },
  "body": {},
  "response": { "status": 200, "body": { "status": "00", "code": 0 } }
}
```

请求体按 JSON 解析，解析失败时保存为字符串；没有请求体时为 `null`。`response` 是返回给 shell 的状态码和响应内容。

调试 API 的访问不会记录在请求记录里。

## 模拟响应

学生、任务和路线固定，数据在 `data.json`，修改后重启 backend 生效：

- 学生 `mock001` / `Mock 学生` / `Mock 大学`，学校代码 `99999`
- 任务的 `runPointList` 可以放多条路线，`getRunBegin` 接受其中任一路线的 `pointId`
- 任务日期 2020-01-01 至 2099-12-31，没有时段限制

主成绩校验里的里程要求、`fitDegree` 要求和用时上限也取自 `data.json` 里任务的 `mileage`、`fitDegree`、`maxTime`。

`getRunBegin` 每次生成新的 `scantronId`，同时记录本次跑步类型、任务和路线。主成绩 `sunRunExercises` 会校验：

- 请求带 token（`Authorization: Bearer` 或请求体 `token`）
- `scantronId` 存在且尚未提交
- 请求里的 `runType`、`taskId`、`stuNumber`、`schoolCode` 与本次跑步或学生一致
- 任务跑和耐力跑的 `km`、`fitDegree` 达到任务要求，所有跑步的 `usedTime` 不超过任务上限

轨迹详情 `sunRunExercisesDetail` 再校验会话存在、主成绩已提交且未重复提交；任务跑和耐力跑至少要求一个轨迹点。成功返回 `{ "status": "00", "code": 0, "msg": "提交成功" }`，业务失败返回 HTTP 200 和 `{ "status": "01", "code": 1, "msg": "..." }`，成绩归属不一致时 `status` 为 `"-14"`。

打点和提交之外，还实现了首页、公告、早操、学校首配置、开跑配置、人脸和摄像头配置、耐力跑成绩等接口需要的字段。未列出的路径返回 `{ "status": "00", "code": 0, "msg": "backend: <路径>" }`。

## 和 shell、client 联调

shell 启动时固定后端到仿真：

```sh
cd shell
node index.js --base-url http://127.0.0.1:18080
```

或者在 client 页面里点“填入仿真后端”，再设置登录态。

client 启动时默认读取仿真后端的 `/_debug/requests`，页面“仿真后端”面板显示收到的数据：

```sh
cd client
node index.js
```

后端不在默认地址时：

```sh
node index.js --backend http://127.0.0.1:18090
```

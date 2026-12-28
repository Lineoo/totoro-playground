# 充能面包 #

后端仿真。一个 HTTP 服务接收小程序（通过 shell）发来的请求，返回一组固定的模拟响应，并把收到的数据留在内存里供调试读取。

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

- `GET /_debug/requests`：读取收到的请求，返回 `{ inbound: [...] }`，按到达顺序排列，最多保留 500 条
- `DELETE /_debug/requests`：清空记录，返回 `{ inbound: [] }`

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

## 模拟响应

目前只实现跑通一次阳光跑所需的最少接口：学校列表、token 登录、任务路线、开跑、人脸配置检查、主成绩和轨迹详情提交。其余路径返回 `{ "status": "00", "code": 0 }`。学生、任务、路线、`scantronId` 都是固定值。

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

# 天线猫猫 #

遥控 shell 层的网页。零依赖，一个 Node 服务托管静态页面，并把 `/api/shell/*` 转发给 shell。

## 启动

```sh
cd client
node index.js
```

打开 `http://127.0.0.1:18082`。

shell 和仿真后端可以在页面的“服务”面板里启动和停止；要求它们的地址是本机 HTTP 地址（默认就是）。也可以按各自 README 先手动启动，这种外部启动的服务 client 能查看状态，但不能停止。

```text
--port <port>     监听端口，默认 18082
--host <host>     监听地址，默认 127.0.0.1
--shell <url>     shell 地址，默认 http://127.0.0.1:18081
```

## 页面能做什么

- 查看 shell、仿真后端的运行状态，启动或停止由 client 拉起的本机服务
- 查看手机状态：登录态、跑步状态、主成绩/轨迹详情提交结果、定位、传感器、摄像头、存储键，以及原始状态 JSON
- 设置 token（可选 baseUrl、schoolCode 或直接给 userInfo）；“填入仿真后端”会把 baseUrl 填成仿真后端地址
- 注入 GPS、发送加速度和陀螺仪数据
- 上传/清空摄像头照片
- 开始跑步（runType、人脸检查、离场保护）与结束提交
- 查看最近的网络请求记录，展开响应数据
- 查看仿真后端收到的数据：方法、路径、请求头、请求体，可清空
- 每秒自动刷新，可关闭

## 实现

- `index.js`：静态文件服务 + 服务进程管理 + `/api/shell/*` 反向代理到 shell + `/api/backend/*` 反向代理到仿真后端的 `/_debug/*`，默认只监听本机
- `public/`：原生 HTML/CSS/JS，无构建步骤
- 页面不直接跨域请求 shell，也不需要改 shell 的 CORS
- shell、backend 和服务管理接口与字段说明见 [docs/api.md](../docs/api.md)

## 自测

```sh
cd client
node --check index.js && node --check public/app.js
```

联调时用后端仿真：

```sh
cd backend && node index.js                                    # 终端 1
cd shell && node index.js --base-url http://127.0.0.1:18080  # 终端 2
cd client && node index.js                                    # 终端 3
```

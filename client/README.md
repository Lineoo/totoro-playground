# 天线猫猫 #

一个 Node 服务托管静态页面，用 Web UI 管理状态。

API 见 [docs/api.md](../docs/api.md)。

默认监听 `http://127.0.0.1:18082`。

```text
--port <port>     监听端口，默认 18082
--host <host>     监听地址，默认 127.0.0.1
--shell <url>     shell 地址，默认 http://127.0.0.1:18081
```

仓库：

```
client/
- public/
  - app.js
  - index.html
  - style.css
  - miniapp.html
  - miniapp.js
  - autorun.js    # 自动跟随：路线插值、配速与系统误差控制、偏离路线、突发停顿、传感器模拟
- index.js
- package.json
- tokenScan.js    # 扫描获取本地 token
```

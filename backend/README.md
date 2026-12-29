# 充能面包 #

后端仿真。一个 HTTP 服务接收小程序（通过 shell）发来的请求，维护跑步会话并返回模拟响应，同时把收到的数据留在内存里供调试读取。

API 见 [docs/api.md](../docs/api.md)。

默认监听 `http://127.0.0.1:18080`。

```text
--port <port>     监听端口，默认 18080
--host <host>     监听地址，默认 127.0.0.1
--quiet           不输出收到的请求
```

仓库：

```
backend/
- data.json    # 模拟数据
- index.js
- package.json
```

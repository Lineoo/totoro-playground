# 咱聊贝壳 #

一个常驻的模拟环境服务器。内部持有一台“手机”的状态，外部通过 HTTP API 修改这些状态并观察运行结果。

模拟层能力见 [docs/shell.md](../docs/shell.md)。操作 API 见 [docs/api.md](../docs/api.md)。

默认监听 `http://127.0.0.1:18081`。默认后端是 `https://wxxcx.xtotoro.com`。

```text
--port <port>       监听端口，默认 18081
--host <host>       监听地址，默认 127.0.0.1
--verbose           输出请求明细
```

仓库：

```
shell/
- lib/
  - loader.js         # 加载 app-service.js 和 app-wxss.js
  - runtime.js        # 小程序运行时：AppService + WebView
  - scenario.js       # 小程序状态注入
  - autorun.js        # 自动跑状态注入：配速波动、停顿、海拔起伏、路线随机偏移、跟随 client 提供的路径与轨迹
  - phone.js          # 手机设备信息
  - wx.js             # wx API
- index.js            # HTTP/CLI 入口
- package.json
```

## 实现约束

这个模拟层仅负责最小一组模拟：

- 加载并运行小程序
- 小程序状态注入
- 模拟手机设备信息
- 模拟 wx API

仿真性约束：

- 所有小程序状态注入，改动默认逻辑的部分都显式来自 client 或者反馈给 client，极力避免隐藏行为。

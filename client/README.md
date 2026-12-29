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
- index.js
- package.json
- tokenScan.js    # 扫描获取本地 token
```

## 手机状态持久化

启动页从浏览器 `localStorage`（键 `totoro-playground.phone`）读取并显示保存的设备特征和 GPS：

- 设备特征：`brand`、`model`、`system`、`buildId`、`xweb`、`mmwebSdk`、`mmwebId`、`netType`（这些字段决定 UA）
- GPS 定位：`latitude`、`longitude`、`accuracy`、`speed`、`altitude`

没有记录时，框内显示带默认值的 UA 配置表单，并提示用微信扫码打开 `httpbin.org/user-agent` 查看当前 UA；首次点“启动”会保存并注入表单中的 UA。有记录时点“启动”会注入保存的设备和定位，“清除”后回到默认配置。成功应用设备或定位后立即写回。token、学生信息、小程序存储、页面栈和跑步状态都不保存，仍需每次手动登录。

新 shell 启动时没有页面，`app.onLaunch` 也不读取设备或定位，所以在登录前完成注入不会把默认设备带给页面。保存内容只在当前浏览器和端口下可见（`localStorage` 按 origin 隔离）。

## 位置注入限制

跑步进行中或正在结束时，设置页的浏览器定位按钮和地图点击都不再修改位置；非跑步状态下地图始终可以点击。环境模拟页的手动坐标注入不受此限制。

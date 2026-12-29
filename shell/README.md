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
  - autorun.js        # 自动跑状态注入：偏离、停顿、人工熵源、轨迹与后续路径预览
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

## 已知限制

- 不实现 `app.js` 的跨进程离线队列：`RunInfo-*` 只存在本次进程内存里，不会在下次启动自动重试历史失败成绩。
- 传感器不会自动采样，只有调用 API 或开启 `POST /auto-push` 的自动补推时才会产生事件；原始逻辑仍会创建 `motionAnalyzer` 并上传遥测摘要，但采样点为空。如果学校严格要求传感器特征，这次成绩可能不达标。
- 设备信息默认是 `Xiaomi 14 / Android 14 / 微信 8.0.66 / Chrome 146`，UA 带有 `XWEB`、`MMWEBSDK`、`MMWEBID`、`NetType` 字段，`MMWEBID` 默认随机生成；可通过 `POST /device` 修改，UA 和 `getSystemInfoSync` 会同步更新。HTTP 请求只在关闭域名校验时才会发出，此时 Referer 按浏览器规则被剔除；HTTPS 请求始终带 `servicewechat.com` 的 Referer。
- 不会自动 `wx.login` 刷新 token。token 过期会在 `POST /token` 阶段直接报错。
- shell 不画界面，由 client 按渲染树显示；不会播放音频。摄像头只提供照片文件，不做真实采集。
- 登录页、学号绑定和未解包的其余分包未纳入主流程。地图为简化显示，没有真实瓦片和手势；视频、扫码、选图和上传都是模拟行为。
- 壳子直接调用 `stopRun`，绕过 UI 的“未达里程/结束确认”，但服务端仍会按自己的规则判定。
- 离场保护默认保留；如果注入的坐标不是学校路线，可能触发离场暂停或终止，可用 `offsiteGuard: false` 关闭。
- 服务默认只监听本机，没有鉴权；对外暴露前自行处理网络和访问控制。

## 常见报错

- `GetStudentInfoByToken 失败`：token 失效、不是该学校后端的 token，或 baseUrl 不对。
- `没有拿到可用路线/任务`：当前没有任务、不在任务日期内，或学校后端不对。
- `未能进入跑步状态`：冒号后会带页面最后一次弹窗内容，例如起点离路线太远；也可看前面的 `[modal]` 日志。常见是未到任务时间、起点离路线太远、`startUpNote` 或 `getRunBegin` 被服务端拒绝。跑步前先设置一个在路线附近的 GPS。
- 主成绩 `ok=false`：看 `/state` 里的 `submission`，必要时加 `--verbose`。
- `没有这个接口`：检查方法和路径。

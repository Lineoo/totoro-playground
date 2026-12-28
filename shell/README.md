# 咱聊贝壳 #

这个壳子直接加载 `../app/app-service.js` 里的原始 `pages/run/index.js` 模块，用一个轻量微信运行时模拟 `wx` API，让你在命令行里注入：

- 自定义 token
- 自定义坐标序列（GPX 或文本）
- 可选的学校后端地址、跑步类型、回放速度

它会完整走原始跑步页的开跑、定位处理、离场保护、结束、成绩提交和轨迹详情上传逻辑。它不渲染页面，也不实现摄像头、音频播放和传感器采集。

## 环境

- Node.js 18 或更高
- 无第三方依赖

## 快速开始

```sh
cd /tmp/dsh/longmao/shell

LONGMAO_TOKEN='你的 token' \
node index.js --track /path/to/your-track.gpx
```

建议用环境变量传 token，避免出现在 shell 历史和进程参数里。

如果学校使用独立后端：

```sh
node index.js --token '...' --track track.gpx --base-url https://your-school-domain
```

或只给学校代码，让壳子从默认后端查学校列表里的 `domainUrl`：

```sh
node index.js --token '...' --track track.gpx --school-code 10300
```

默认后端是 `https://wxxcx.xtotoro.com`。

## 坐标序列格式

### GPX

支持 `<trkpt>`、`<rtept>`、`<wpt>`，会读取 `lat`、`lon` 和可选 `<time>`。

### 文本

每行一个点：

```
lat,lng
lat,lng,time
```

例子：

```
32.00000,118.00000
32.00005,118.00000,2026-01-01T08:00:02Z
32.00010,118.00000,1767225604
```

- 支持逗号、空格或分号分隔。
- 行首 `#` 或 `//` 视为注释。
- `time` 可以是 ISO 时间、Unix 秒或毫秒；没有时间时按 `--speed` 计算间隔。

回放是**实时**的：有 `<time>` 就按时间差等待，没有就按两点距离除以 `--speed` 等待。壳子不会伪造系统时间，也不会加速回放。

## 常用选项

```text
--token <token>          token，或使用 LONGMAO_TOKEN 环境变量
--track <文件>           必填，GPX 或文本坐标序列
--base-url <url>         学校后端地址，默认 https://wxxcx.xtotoro.com
--school-code <code>     自动从学校列表找 domainUrl
--run-type <0|2|3>       0 阳光跑任务（默认），2 自由跑，3 自助耐力跑
--speed <m/s>            无时间戳轨迹的回放速度，默认 3.0
--min-interval <ms>      相邻点最小等待，默认 200
--max-interval <ms>      相邻点最大等待，默认 60000
--user-info <文件>       直接提供学生信息，跳过 GetStudentInfoByToken
--no-offsite-guard       关闭离场自动暂停/终止保护
--keep-face-checks       保留原始人脸检查（壳子没有摄像头，通常会卡住）
--verbose                输出请求明细和每个点的进度
--help
```

## 它怎么工作

1. 用 token 调 `GetStudentInfoByToken` 拿到 `snCode`、学校信息，写入模拟存储。
2. 用 `lib/loader.js` 解析 `../app/app-service.js` 里的 `define(...)` 模块，加载原始 `pages/run/index.js`。
3. `lib/wx.js` 模拟 `wx.getStorageSync/request/getLocation/onLocationChange/showModal/...`。
4. `lib/page.js` 提供 `Page` 实例、`data` 和 `setData` 的路径更新（支持 `polyline[0].points` 这类键）。
5. 调原页面的 `onLoad`、`onShow` 初始化任务/路线，再调 `startRun`。
6. 按轨迹时间或距离逐点注入 `wx.onLocationChange` 回调。
7. 轨迹结束后调原页面的 `stopRun`，由原逻辑提交 `sunRunExercises` 和 `sunRunExercisesDetail`。

## 默认行为里做的两处适配

- **跳过客户端人脸检查**：原页面会打开摄像头拍照，壳子无法提供真实照片。默认把起跑人脸、随机中途人脸、终点人脸、手机打卡的入口绕过；服务端如果强制人脸，成绩仍可能被判定无效。传 `--keep-face-checks` 可保留原始逻辑，但会因为没有相机而停住。
- **弹窗自动处理**：无人值守运行时，弹窗默认按“确认”处理，但 `重试提交`、`去打卡`、`去核验`、`去制证` 会按取消处理，避免循环重试或打开无法工作的摄像头。

## 已知限制

- 不实现 `app.js` 的跨进程离线队列：`RunInfo-*` 只存在本次进程内存里，不会在下次启动自动重试历史失败成绩。
- 不合成加速度计/陀螺仪事件。原始逻辑仍会创建 `motionAnalyzer` 并上传遥测摘要，但采样点为空。如果学校严格要求传感器特征，这次成绩可能不达标。
- 设备信息固定为 `Xiaomi / Android Device / Android 14 / 微信 8.0.50`，可在 `lib/wx.js` 的 `getSystemInfoSync` 里修改。
- 不会自动 `wx.login` 刷新 token。token 过期会在 `GetStudentInfoByToken` 阶段直接报错。
- 不会渲染页面、不会播放音频、不会调用真实相机。
- 壳子直接调用 `stopRun`，绕过 UI 的“未达里程/结束确认”，但服务端仍会按自己的规则判定。
- 离场保护默认保留；如果导入的轨迹不是学校路线，可能触发离场暂停或终止，可用 `--no-offsite-guard` 关闭。

## 自测

不连真实服务，使用仓库里的 mock server：

```sh
cd /tmp/dsh/longmao/shell
node dev/run-mock.js
```

也可以分开跑：

```sh
node dev/mock-server.js
# 另一个终端
node index.js --token test-token \
  --track tracks/sample-track.txt \
  --base-url http://127.0.0.1:18080 --speed 3
```

mock server 会返回一个假学生信息和一条与示例轨迹重合的路线，用来验证壳子能完整跑通。

## 常见报错

- `GetStudentInfoByToken 失败`：token 失效、不是该学校后端的 token，或 `--base-url` 不对。
- `没有拿到可用路线/任务`：当前没有任务、不在任务日期内，或学校后端不对。
- `未能进入跑步状态`：看前面的 `[modal]` 日志；常见是未到任务时间、起点离路线太远、`startUpNote` 服务端拒绝。
- 主成绩 `ok=false`：看输出的 `code/status/msg`，必要时检查 `RunInfo-*` 和 `--verbose` 日志。

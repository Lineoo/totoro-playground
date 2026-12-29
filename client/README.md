# 天线猫猫 #

遥控 shell 层的网页。无构建步骤，地图使用 Leaflet；一个 Node 服务托管静态页面，并把 `/api/shell/*` 转发给 shell。

## 启动

```sh
cd client
npm install
node index.js
```

打开 `http://127.0.0.1:18082`。

shell 和仿真后端可以在页面里启动和停止；要求它们的地址是本机 HTTP 地址（默认就是）。也可以按各自 README 先手动启动，这种外部启动的服务 client 能查看状态，但不能停止。

```text
--port <port>     监听端口，默认 18082
--host <host>     监听地址，默认 127.0.0.1
--shell <url>     shell 地址，默认 http://127.0.0.1:18081
```

## 页面能做什么

页面分四个标签页：

- **首页**：启动、登录、设置、跑步、结算五步流程，顶部进度条可点击切换
  - 启动：启动/停止 shell，启动成功后进入登录；shell 已在运行时按钮变为停止。“仿真启动”会同时启动 backend，并用 backend 地址覆盖 shell 的 baseUrl
  - 登录：居中输入 token，也可点“一键获取 token”只读扫描本机微信小程序进程内存抓取 token 并逐个通过 shell 登录验证，可点“随机 token”生成占位 token；登录成功后进入设置并锁定登录输入，可退出登录；高级选项可填 baseUrl、schoolCode 或 userInfo，其中 baseUrl 会覆盖 shell 当前后端
  - 设置：与跑步页共用左侧地图；进入时从 shell 获取当前任务和路线并渲染。可用“浏览器定位”或直接点击地图设置位置，两种方式都会把 GPS 直接发送给 shell 并重新获取路线；右侧可以选择路线和跑步模式（0 阳光跑任务、2 自由跑、3 自助耐力跑），下方“开始跑步”会把所选模式和路线发给 shell 并进入跑步页，跑步中显示“继续跑步”。定位缺失或离路线太远时，错误提示会带上页面最后一次弹窗内容
  - 跑步：左侧地图显示当前模拟定位（可拖动、缩放、回到定位），可在卫星图（高德）与街道图（OpenStreetMap）之间切换；右侧上方是横向并列的陀螺仪/加速度计实时折线图，下面显示时间、配速、拟合度三项跑步数据，再下面是简易/高级/自动化三个操作标签。简易模式是方向摇杆，拖动摇杆后每秒按摇杆方向和跑步速度（最大 3 m/s）向 shell 发送新 GPS，同时发送带随机误差的加速度计和陀螺仪数据；摇杆未拖动时也会每秒发送微弱的 GPS 漂移和传感器噪声，松开或离开跑步页停止；高级和自动化仍为占位。离场暂停时仍保持跑步锁定，摇杆可用于沿路线移动恢复跑步；面板下方“结束并提交”在非跑步状态下禁用
  - 结算：占位
  - 开始跑步、结束并提交按钮的运行状态由 shell 状态驱动
- 顶部右侧显示当前状态：Web UI 未连接、Shell 未连接、未登录、已登录、跑步中、跑步暂停
- 操作通知固定在左下角，不自动消失；右下角另有全局“小程序消息”区域，在任何页面都显示来自小程序内部的弹窗提示和轻提示，弹窗会保持到手动关闭，轻提示数秒后消失
- **环境模拟**：顶部是 shell 服务的启动/停止，下面保留手机状态、原始状态 JSON、小程序动作记录（读取 GPS、传感器、相机、弹窗提示等，可清空）、出站流量（shell 发给后端的请求，可展开查看返回内容、清空或导出原始 JSON），以及设备信息（品牌/型号/系统/Build/XWEB/MMWEBSDK/MMWEBID，修改后同步更新 UA）、GPS、传感器、摄像头、跑步等控制面板
- **后端仿真**：顶部是 backend 服务的启动/停止；下方两列，左侧是仿真状态和入站请求（含返回内容，可清空或导出原始 JSON），右侧是操作块。backend 不主动发起网络请求，操作块只调用 `/_debug/*`：刷新状态和重置状态
- **小程序**：显示 shell 导出的原始页面渲染树（首页、跑步、结算、设置、我的），页面栈、组件、事件和微信 API 都在 shell 运行，client 只负责绘制。支持点击/输入/触摸、组件弹窗与选择器、原生导航栏和 tabbar、下拉刷新；打开过本页签后 shell 的弹窗改为交互式。地图是简化的 SVG 路线，登录页和分包页面不在当前范围

其他：

- 查看 shell、仿真后端的运行状态，启动或停止由 client 拉起的本机服务
- 每秒自动刷新，可关闭

## 实现

- `index.js`：静态文件服务（含从 `node_modules/leaflet/dist` 提供 Leaflet）+ 服务进程管理 + `/api/shell/*` 反向代理到 shell + `/api/backend/*` 反向代理到仿真后端的 `/_debug/*` + 本机 token 内存扫描接口 `/api/token-scan` + `/miniapp/template.js`（返回 `../app/app-wxss.js`）+ `/icon/*` 和 `/miniapp-assets/*`（返回 `../app` 里的静态资源），默认只监听本机
- `tokenScan.js`：Linux 下只读扫描微信 WMPF 进程（`WeChatAppEx` / `WeChatAppEx.bin`）的 `/proc/<pid>/mem` 找 `WXXCX` token 候选；不写内存、不打印 token。默认 `ptrace_scope=1` 时会提示权限不足，按页面提示临时降到 0 后重试
- `public/`：原生 HTML/CSS/JS，无构建步骤；地图用 Leaflet，加载高德卫星瓦片和 OpenStreetMap 街道瓦片
- `public/miniapp.html`、`public/miniapp.js`：“小程序”页签里的 iframe 页面和渲染器；从 `/miniapp/template.js` 加载 `../app/app-wxss.js`（按需注入已用页面的 WXSS），轮询 `/api/shell/view`，把点击、输入、触摸、弹窗、tabbar 和返回操作回传给 shell
- 页面不直接跨域请求 shell，也不需要改 shell 的 CORS
- shell、backend 和服务管理接口与字段说明见 [docs/api.md](../docs/api.md)；小程序侧模拟范围见 [docs/shell.md](../docs/shell.md)

## 自测

```sh
cd client
node --check index.js && node --check public/app.js && node --check public/miniapp.js
```

联调时用后端仿真：

```sh
cd backend && node index.js                                    # 终端 1
cd shell && node index.js --base-url http://127.0.0.1:18080  # 终端 2
cd client && node index.js                                    # 终端 3
```

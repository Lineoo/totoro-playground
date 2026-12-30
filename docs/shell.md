# 模拟环境：小程序 - 微信

shell 在 Node 里模拟微信客户端、基础库和原始小程序页面之间的交互；client 只按 shell 输出的渲染树绘制界面。这里记录“小程序 - 微信”侧的模拟范围，shell 自己的 HTTP API 见 [api.md](api.md)。

当前主流程范围：

- 首页 `pages/index/index`
- 跑步 `pages/run/index`
- 结算 `pages/run/statement`
- 设置 `pages/setting/index`
- 我的 `pages/me/index`
- 已解包的 8 个分包：成绩管理、历史、申诉、早操、视频学习、制证、FAQ、其他运动，共 10 个页面

登录页和未解包的其余分包未纳入主流程。

状态说明：

- **已实现**：行为基本可用
- **部分**：正常流程能用，但接口或效果有省略
- **桩**：调用成功或返回固定值，但没有真实效果
- **未实现**：没有对应实现，或固定失败

## 页面与组件运行时

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| App / Page / Component / Behavior 注册 | 已实现 | 读取 `app/app-service.js` 的原始模块，运行 `App.onLaunch`、页面生命周期和组件生命周期 |
| 路由与页面栈 | 已实现 | `navigateTo`、`redirectTo`、`switchTab`、`reLaunch`、`navigateBack`、`getCurrentPages`、页面 query；`navigateTo` 到 tab 页按 `switchTab` 处理，比微信宽松 |
| 页面配置 | 已实现 | `app-config.json` 和页面 JSON 里的 `usingComponents`、`window`、`navigationStyle` |
| 组件系统 | 部分 | properties、data、observers（含 Vant `watch`）、behaviors、created/attached/ready/detached、methods、slots、`triggerEvent`、`selectComponent`、`selectAllComponents`、relations 的 `getRelationNodes`、externalClasses 的类名注入；未实现 relations 的 linked 回调、pageLifetimes 等 |
| WXML 模板 | 已实现 | 在 Node 主 realm 执行 `app/app-wxss.js` 和各已解包分包 `page-frame.js` 里的 `$gwx`，按 `usingComponents` 递归展开组件和 slot |
| WXSS | 部分 | client 按当前页面和实际用到的组件调用 `__wxAppCode__[*.wxss]` 注入样式；没有组件级样式隔离，样式全部全局生效 |
| 事件 | 部分 | client 回传 tap、input、change、confirm、touch*、longpress、focus、blur、transitionend 和视频的 play/pause/ended/timeupdate 等事件，支持冒泡和 catch；触摸事件来自 iframe 内的真实 touch 事件（桌面需用 DevTools 设备模式或触摸屏），按住 350ms 不动会合成 longpress；scroll 等尚未接 |
| 下拉刷新 | 部分 | `onPullDownRefresh`、`wx.stopPullDownRefresh` 已实现，可由 client 手势或 `POST /pull-refresh` 触发；`startPullDownRefresh` 未实现 |
| tabbar / 导航栏 | 已实现 | 按 `app-config.json` 的 `tabBar` 绘制原生 tabbar（含 base64 图标），页面 `window` 配置控制导航栏；应用没有使用自定义 tabbar |
| 登录态 | 已实现 | 通过 `POST /token` 注入 token 和 userInfo，页面正常读写 storage；登录页不在主流程内 |

`app.globalData.host` 和 `userInfo` 同步自 `/state` 的 `baseUrl`、`userInfo`，都由 `/token` 显式设置。定位和传感器数据写入 shell 基准状态后，统一由传感器推送的独立时钟触发页面回调。

主流程实际用到的组件已经能展开运行：

- Vant：`van-popup`、`van-picker`、`van-picker-column`、`van-overlay`、`van-transition`、`van-icon`、`van-loading`、`van-button`、`van-cell`、`van-cell-group`、`van-tabs`、`van-tab`、`van-field`、`van-uploader`、`van-dialog`、`van-calendar`、`van-empty`、`van-image`
- 项目组件：`bubble-modal`
- 原生组件：`view`、`text`、`image`、`button`、`input`、`textarea`、`switch`、`scroll-view`、`map`、`rich-text` 等，由 client 近似实现

## wx API

### 存储

- **已实现**：`getStorageSync`、`setStorageSync`、`removeStorageSync`、`clearStorage`、`getStorageInfoSync`、`getStorage`、`setStorage`、`getStorageInfo`
- 数据保存在 shell 进程内存里，不跨进程持久化。

### 网络

- **已实现**：`request`，走真实 HTTP，记录出站请求、返回值、超时，支持回调形式
- `request` 未实现 `RequestTask.abort`、`onHeadersReceived`、Promise 返回形式
- **未实现**：`login`（固定失败）、`uploadFile`、`downloadFile`、`connectSocket`

### 导航与界面

- **已实现**：`navigateTo`、`redirectTo`、`switchTab`、`reLaunch`、`navigateBack`、`setNavigationBarTitle`、`setNavigationBarColor`、`showTabBar`、`hideTabBar`、`showModal`、`showLoading`、`hideLoading`、`stopPullDownRefresh`
- **部分**：`showModal` 不带 `editable` 输入框；`showToast` 只显示文字，不渲染 icon；`showLoading` 只控制标题和遮罩
- **桩**：`showShareMenu`、`pageScrollTo`
- **未实现**：`showActionSheet`、`startPullDownRefresh`、`onTabItemTap`

### 系统与设备

- **已实现**：`getSystemInfoSync`、`getSystemInfo`、`nextTick`、`canIUse`
- 设备信息由 `/device` 注入，未注入时使用 shell 内置的默认设备特征；`/state` 的 `deviceDefault` 会反馈当前是否仍在使用默认特征。
- **部分**：`getSetting` / `openSetting` 返回固定授权状态；`createSelectorQuery` 返回固定矩形；`setScreenBrightness` / `getScreenBrightness`、`setKeepScreenOn`、`vibrateShort` / `vibrateLong` 只记录或返回固定值
- **桩**：`createAnimation`、`createCanvasContext`、`getUpdateManager`
- **未实现**：设备方向、窗口尺寸变化、剪贴板等

### 位置与传感器

- **已实现**：`getLocation`、`onLocationChange`、`offLocationChange`、`onLocationChangeError`、`offLocationChangeError`、`startLocationUpdate`、`startLocationUpdateBackground`、`stopLocationUpdate`
- **已实现**：加速度计和陀螺仪的 `start*`、`stop*`、`on*Change`、`off*Change`
- 位置来自 shell 状态接口注入，新 shell 默认位于 32, 118（精度 10，速度 0，海拔 0）。`POST /location`、`/accelerometer`、`/gyroscope` 只更新基准状态，不直接发给小程序；小程序收到的数据统一由 `POST /sensor-push` 控制，GPS、加速度计和陀螺仪各自有独立时钟，时钟的均值和噪声、GPS 位置、GPS 精度、GPS 速度、GPS 海拔、加速度和陀螺仪的噪声均可独立配置。
- 自动跑由 shell 内的状态注入维护，可通过 `POST /autorun` 启动、配置或停止；它直接推进位置、海拔和传感器基准状态，不依赖浏览器存活。跟随路径完全由 client 提供或通过 `PUT /autorun/path` 更新，shell 不读取小程序路线，也不负责引导点和 Snake 变形。海拔以启动时的 GPS 海拔为基准，随里程平滑起伏。
- 自动跑可通过 `POST /autorun` 的 `offsetRange` 配置相对路线的随机平滑偏移，偏移半径单位为米，默认 3 米。
- 传感器推送总开关和各个传感器的启用开关统一替代原来的信号开关；关闭期间自动跑仍会推进内部基准状态，但不向小程序推送对应数据。
- **部分**：`getSystemSetting` 返回模拟系统开关，`locationEnabled` 跟随传感器推送的 GPS 启用状态
- **未实现**：真实 GPS、`chooseLocation`、模糊定位

### 摄像头、文件与音频

- **部分**：`createCameraContext().takePhoto` 返回 `POST /camera` 提供的照片，不是真实相机
- **部分**：`getFileSystemManager().readFile/readFileSync` 只支持读取上面提供的照片文件或内置占位图
- **部分**：`chooseMedia`/`chooseImage` 返回照片或内置占位图；`uploadFile` 直接返回成功和 `/mock-upload.svg`，不真正上传；`getFileInfo` 返回对应文件大小
- **部分**：`scanCode` 返回 `POST /scan` 注入的扫码结果，未注入时失败
- **桩**：`previewImage` 只回调成功
- **桩**：`createInnerAudioContext`、`getBackgroundAudioManager`、`setInnerAudioOption` 只维护对象状态，不播放音频、不触发真实的播放事件
- **桩**：`createVideoContext` 只记录播放、暂停、跳转等调用，不控制真实视频
- **未实现**：`openDocument`、`downloadFile`、相册读写、真实上传

### 地图

- **部分**：`map` 组件支持 `latitude`、`longitude`、`scale`、`markers`、`polyline`、`circles`、`showLocation`、`enableSatellite`；marker 支持 `iconPath`、`width`/`height` 和 callout 文本，polyline 支持颜色、线宽和描边，circle 支持描边和填充
- client 用 Leaflet 渲染地图，街道图和卫星图瓦片来自高德，支持拖拽和滚轮/触摸缩放；视野变化通过 `POST /map` 回报给 shell
- **部分**：`createMapContext` 支持 `moveToLocation`、`includePoints`、`getCenterLocation`、`getRegion`、`getScale`；`translateMarker` 只回调成功
- **未实现**：地图事件、`showCompass`、`enable3D`、覆盖物增删接口和动画

### 授权与用户信息

- **已实现**：`getUserProfile` 返回模拟用户信息；`requestSubscribeMessage` 固定返回 `accept`
- **未实现**：`wx.login` 的真实登录换 token、手机号授权、订阅消息真实授权、绑定学号

## 与 shell HTTP 的关系

- `GET /view` 返回当前页面的渲染树、页面配置和原生 UI 状态。
- `GET /events` 记录小程序动作；`GET /notifications` 记录 shell 发给 client 的通知，例如登录后切换到首页、打开跑步页。client 在左下角全局通知通道按多条消息显示并自动超时，右下角通道留给小程序提示。
- `POST /event` 回传页面事件，`POST /modal` 回答弹窗，`POST /tabbar` 切换 tab，`POST /back` 返回，`POST /pull-refresh` 触发下拉刷新。
- client 打开过左侧小程序悬浮面板后，`showModal` 会等待界面响应；未打开时保持无人值守自动处理（默认确认，`重试提交`、`去打卡`、`去核验`、`去制证` 按取消）。

## 未模拟

- 登录页、学号绑定、短信验证码、微信授权登录
- 未解包的其余分包页面：成绩云、全部成绩、学生成绩、阳光跑公告、补卡、准考证、耐力跑成绩、分享等
- 微信原生地图及地图事件（瓦片和拖拽由 client 近似）、摄像头、音频、视频、支付、蓝牙、语音
- 通过 `app.js` 跨进程恢复离线成绩；`RunInfo-*` 只存在本次进程内存里
- scroll、longpress 等页面事件，以及未列出的其他原生组件行为

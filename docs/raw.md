# 龙猫体育锻炼 小程序内部逻辑

AppID：`wx8e8598deed63f9b1`
分析版本：`75`（2026-12-21 的包）
分析来源：仅本地 flatpak 微信的加密包，解密解包后阅读；没有参考 totoro-heaven。

## 一句话概括

这是一个 UniApp 编译的微信小程序。客户端主要负责：选学校、微信登录与手机号绑定、拉取学校任务和路线、采集 GPS/传感器数据、做设备端风控提示、把轨迹和成绩提交给服务端。真正判定成绩是否有效、任务是否完成、人脸是否匹配的逻辑在服务端，客户端提交的成绩字段很多，服务端可交叉校验。

## 1. 技术栈和包结构

- 上层是 UniApp 风格的页面组织，但页面代码已被微信编译工具打成 `app-service.js` 加分包 chunk。
- UI 组件主要来自 `miniprogram/miniprogram_npm/vant-weapp` 和一套较新的 `vantNew`。
- `app.json` 使用分包，且 `lazyCodeLoading: requiredComponents`。
- 主包页面：登录、首页、登录设置、跑步、跑步结算、设置、我的、关于、BMI、PC 提示、阳光跑 H5、fitness H5 等。
- TabBar 三项：首页、跑步、我的。
- 分包目录（每项都是 `pages/<name>/index` 形式）：
  - scoreCloud、studentScoreAllTable、studentScore、scoreMgt
  - history、enduranceScore、otherSport
  - appeal、noTestAppeal
  - morningSign
  - admissionTicketcopy、admissionTicket、reissueCard
  - videoLearning、sunrunNote、share、FAQ
- `app.json` 还声明了 `preloadRule`，进入首页时预加载成绩、历史、申诉、FAQ、其他运动、制证、视频学习、早操等分包。
- 包内残留一份旧版跑步页代码（模块标识以 `A5908C57...` 开头），它包含更老的随机人脸和手机打卡逻辑，但没有在 `app.json` 里注册路由，也基本没有被引用，可视为历史遗留死代码。

## 2. 网络层和登录态

### 基础地址

默认 API 根地址：

```
https://wxxcx.xtotoro.com
```

请求工具的真实根地址按这个顺序决定：

1. 学校入口接口返回的 `domainUrl`，存到本地 `schoolBaseUrl`
2. `App.globalData.host`
3. 默认 `https://wxxcx.xtotoro.com`

也就是说，不同学校可能使用不同的独立后端。`getLesseeServerByNewDecode` 的响应里也可能再回写 `schoolBaseUrl`。

其他域名：

- `cppu.xtotoro.com`：跑步提示音、运动音频等静态资源
- `vwx.xtotoro.com/myFitness`：体测或健身 H5
- `oss.xtotoro.com`、`app.xtotoro.com`：少量旧资源或跳转

### 请求封装

封装的模块是 `4ADA1BF20A0D562F2CBC73F53EDBB0D1.js`，主要行为：

- 默认 `POST`，`getData` 为 `GET`。
- 请求头带 `Authorization: Bearer <token>`。
- 成功判定较宽松：HTTP 2xx 即进入业务回调；业务层自己再看 `status/code`。
- 以下情况会自动重新走 `wx.login` 换 token 并重试原请求：
  - HTTP 401
  - 业务 `status` 为 `-13` 或 `-199`
  - `code` 为 `-199`
  - 文案匹配 "token 失效/过期/请重新登录"、"非法访问，登录失败"
- 登录类接口不做自动续签：`getLesseeServerByNewDecode`、`bindLogin`、`getVerificationCode`、`getSunRunFirstConfiguration`。
- 重新登录返回 `code = -6001` 视为未绑定，会清理 token 并跳登录页。
- 请求有 12 秒 loading 兜底定时器，但实际 `timeout` 可由调用方指定，常见 8 到 15 秒。
- 业务成功判断函数只认 `status` 为 `00/200/0`、`code` 为 `00/200/0`，且不认 `-1/-888` 等负值。

### 登录流程

1. 登录页调用 `POST /wxapi/platform/active/getSunRunSchoolList` 拉学校列表。
2. 每项学校包含 `schoolName`、`schoolCode`、`domainUrl`；单学校时直接选中。
3. `wx.login` 拿 code。
4. 用 code 调 `/wxxcx/platform/serverlist/getLesseeServerByNewDecode` 换 token。
5. 存 `token`，再调 `/wxxcx/platform/serverlist/GetStudentInfoByToken` 拿学生信息，存 `userInfo`。
6. 若尚未绑定，走绑定流程：
   - 用学号查 `GetStudentInfo`
   - `getVerificationCode` 发短信
   - `bindLogin` 提交 `schoolCode / phoneNumber / snCode / studentName / vertificationCode / password`
   - 支持 `selectSunRunStudent` 选择学生
7. 本地还会存 `schoolCodeBase`、`schoolNameBase`。
8. 登录页会顺带判断早操签到配置 `getMornSignPaper`。

### 常见本地存储键

`token`、`userInfo`、`schoolBaseUrl`、`schoolNameBase`、`schoolCodeBase`、`runStartTime`、`runMsec`、`runData`、`RunInfo-<id>`、`pendingRunType`、`enduranceRunEnable`、`freeRunOff`、`sunrunFitnessH5Enable/Url`、`hasMorningSign`、`hasReadLocationGuide`、`homeFrontPageCache_<snCode>`、`notice_read_map_v2`、`note_read_v1_<snCode>`、`vibrate` 等。

## 3. 首页和任务数据

首页 `pages/index`：

- 先读 `userInfo` 和 `token`，没有则考虑跳登录。
- `POST /wxxcx/platform/serverlist/getAppFrontPage` 拉首页数据，响应里常见 `sunRunInfoVo`、`todayTotalKm` 等。
- `GET/POST /wxxcx/platform/mornSign/getMornSignPaper` 判断是否有早操签到任务。
- `POST /wxxcx/platform/note/selectSunRunNote` 拉公告，按本地已读记录显示小红点。
- `GET /wxxcx/endurance/getHomeSummary` 拉自助耐力跑开关和汇总。
- 其他入口：历史、成绩、早操、申诉、其他运动、视频学习、fitness H5、耐力跑成绩。
- 首页数据会写本地缓存 `homeFrontPageCache_<snCode>`，用于首屏秒开和下拉刷新。

跑步页靠 `/wxxcx/sunrun/getSunrunPaper` 拉任务：

- 响应核心是 `getSunrunPaperResponseList`。
- 每个任务里包含多条路线 `runPointList`，每条路线有 `pointId`、`pointList`。
- 任务还会带运行规则：`startDate`、`endDate`、`runTimeRuleList`、`minTime`、`maxTime`、`mileage`、`offsetRange`、`faceFlag`、`fitDegree` 等。
- 客户端根据当前位置，从所有任务的所有路线中找最近的一条，作为默认任务和默认路线。
- 跑步类型内部编码与提交给服务端的编码不同：
  - 内部 `0`：普通阳光跑任务
  - 内部 `2`：自由跑
  - 内部 `3`：自助耐力跑
  - 映射到接口：`3 -> "2"`，`2 -> "1"`，其余 `"0"`

## 4. 跑步页完整流程

页面模块：`pages/run/index.js`（在 `chunk_118.appservice.js` 为主）。

### 启动阶段

`onLoad` 时：

- 读 `userInfo`、`pendingRunType`、`freeRunOff`、`enduranceRunEnable`。
- 同步服务端时间，用于以后所有倒计时和轮询。
- 拉跑步配置 `selectSunRunStartConfiguration`、耐力跑开关 `getHomeSummary`。
- 初始化 `motionAnalyzer`，开始麦克风以外的传感器采集准备。
- 初始化路线 `getSunrunPaper`，然后拉路线绘制数据、摄像头配置等。
- 启动后台连续定位，失败则降级到前台连续定位。

### 开始前检查

点击开始后按顺序做：

1. 如果没读过后台定位保护指南，弹一次说明并写入 `hasReadLocationGuide`。
2. 普通任务先调 `selectSunRunRandomConfiguration` 拿随机人脸距离配置。
3. `startUpNote` 做一次服务端环境校验。
4. `checkStartRun` 做客户端前置校验：
   - 平台不能是 windows、mac、devtools，机型不能含 mumu、virtual，否则弹作弊警告。
   - 必须已经拿到任务规则。
   - 任务必须在日期范围和允许时间段内。
   - 必须能拿到有效定位。
   - 当前位置到所选路线的距离必须在允许范围内，否则要求靠近路线或换路线。
   - 普通任务还必须选好有效路线。
5. `getRunBegin` 向服务端申请本次跑步：
   - 提交 `runType`、版本、品牌/型号/系统、`paperId`、`lineId`。
   - 返回 `scantronId`（本次跑步唯一标识）、打卡点数量、摄像头配置、警告标记等。
6. 如果学校开启起跑人脸（`sunrunStartFace=1`），或者耐力跑 `faceFlag` 为 1 或 3，先展示摄像头做人脸核验，通过后再真正开跑。
7. `realStartRun` 真正开始：隐藏 TabBar、保持屏幕常亮、开始音频、重置本地状态、开始定位和传感器采集。

### GPS 和轨迹处理

位置回调里做了较多客户端过滤和补偿：

- 直接丢弃 `mockGps` 或 `isMock` 为真的点，并提示检测到虚拟定位插件。
- 精度大于 100 米直接不用。
- 运行中精度大于 80 米丢弃，精度差时只保留最后有效点。
- 普通速度判断阈值约 12 m/s，超过视为飞点或作弊。
- 用前后点、时间差、路线最近点做轨迹补偿，必要时在两点间插值。
- 需要连续多个样本确认离场，不靠单点误判。
- 每 30 秒把运行状态写入本地，便于被杀进程后恢复。
- 计算 `fitDegree`：把用户轨迹按 5 米间隔加密，判断每个点到参考路线的距离是否小于 25 米，返回匹配比例。
- 路线偏离超过阈值会播音和震动提醒。

### 配速和距离规则

- 从任务里的 `minTime`、`maxTime`、`mileage` 计算最快/最慢配速。
- 平均配速比允许的最慢还慢时播 "配速慢"；比允许的最快还快时播 "配速快"。
- 每次配速提醒至少间隔 2 分钟。
- 每 500 米、1 公里、2 到 5 公里会有语音播报；最后 200 米会提示。
- 自助耐力跑达到 `mileage` 后自动触发结束流程。
- 普通跑步在客户端根据 `mileage` 只做提示，最终完成判定仍看服务端。

### 离场保护（较新版本新增）

仅对普通任务且路线至少 2 个点时启用。阈值不是写死，而是结合任务 `offsetRange` 计算：

- 默认警告距离 65 米，或 `offsetRange` 的 40%，上限 100 米。
- 默认终止距离 160 米，或取 `offsetRange` 更大的值。
- 返回路线距离阈值是警告距离减 15 米，最低 50 米。
- 精度会按比例补偿，最大补偿 35 米。
- 最近 7 个样本、至少 5 个样本、跨度至少 3.6 秒才算确认。
- 确认离场后自动暂停，倒计时 120 秒；回到路线内恢复，超过终止距离则结束。
- 离场结束会带 `forceStop`、`stopReason`、`offsiteDistance` 提交。

### 人脸、摄像头和随机抽查

- 起跑人脸：`checkFaceStartSunRun`，提交 `faceData`、`snCode`、`token`。
- 随机中途人脸：
  - 距离规则由 `selectSunRunRandomConfiguration` 下发，默认 `startDistance=200`、`checkDistance=230`、`offsetDistance=30`。
  - 到点后调 `selectFaceMiddleStatus` 判断是否需要抽查，再调 `faceMiddleStart`。
  - 拍照后调 `checkFaceMiddleSunRun`，同时提交当前距离、经纬度、`scantronId`、`studentName`。
  - 拍照倒计时 30 秒，超时提示成绩可能无效。
  - 在后台时也会通过音频和震动持续提醒。
- 终点人脸：耐力跑结束时复用 `checkFaceStartSunRun` 做终点核验。
- 摄像头杆：
  - `getCameraConfig` 拉摄像头杆位置、距离、轮询间隔。
  - `getCameraPolling` 轮询是否经过摄像头杆。
  - 服务端返回没通过时，客户端播放 "抬头看摄像头" 并提示。
  - 轮询有最大次数限制，一般 15 次。
- 制证页另用 `checkFace` 和 `checkFaceSave` 做人脸底册录入。

### 暂停和结束

- 普通任务最多暂停 2 次；自助耐力跑不允许暂停。
- 版本里出现了单次暂停 30 分钟倒计时，超时会自动提交结束。
- 离场自动暂停另外独立计时 120 秒。
- 结束前如果还有待完成随机人脸，会弹窗要求先处理。
- 停止时计算时间、平均配速、卡路里、轨迹相似度，然后进入提交。

## 5. 成绩提交和离线补偿

### 主成绩

提交到 `/wxxcx/sunrun/sunRunExercises`，主要字段：

`scantronId`、`stuNumber`、`schoolCode`、`runType`、`km`、`usedTime`、`fitDegree`、`avgSpeed`、`steps`、`token`、`version`、`phoneInfo`、`evaluateDate`、`startTime`、`endTime`、`taskId`、`sunrunPathPointList`、`flag`、`pauseCount` 等。

如果离场强制结束，还会附加：

`forceStop`、`stopReason`、`offsiteDistance`。

### 轨迹详情

主成绩成功或已同步后，再提交：

`/wxxcx/platform/recrecord/sunRunExercisesDetail`

主要内容：

- `pointList`：完整轨迹点
- `motionTelemetry`：传感器遥测摘要
- `runType`、`forceStop`、`stopReason`、`offsiteDistance`
- `scantronId`、`token`

### 离线记录

- 每次结束会把记录写到 `RunInfo-<id>`。
- 启动或失败时扫描所有 `RunInfo-` 键：
  - 未同步的重新提交主成绩
  - 主成绩成功但详情失败的补交详情
- 会按学号做归属校验，避免 A 的本地记录被 B 的账号提交。
- 500 毫秒内重复提交会被拦截，提交中再次进入也会被忽略。
- 提交失败会弹窗，可重试或稍后同步。
- 成功后跳到结算页 `pages/run/statement`。

### 传感器遥测

- 采集加速度计和陀螺仪，采样间隔 `game` 或 `ui`。
- 按 10 秒切片记录，保留每段点数、最大间隔、时间戳等摘要。
- 结束时会随轨迹详情上传，供服务端做异常运动特征分析。
- 暂停时停止采集，后台运行会单独标记。

## 6. 接口清单（按模块）

### 学校、账号、登录

- `POST /wxapi/platform/active/getSunRunSchoolList`：学校列表
- `/wxxcx/platform/serverlist/getLesseeServerByNewDecode`：code 换 token
- `/wxxcx/platform/serverlist/GetStudentInfoByToken`：token 换学生信息
- `/wxxcx/platform/serverlist/GetStudentInfo`：学号查学生
- `/wxxcx/platform/serverlist/getVerificationCode`：短信验证码
- `/wxxcx/platform/serverlist/bindLogin`：登录绑定
- `/wxxcx/platform/serverlist/selectSunRunStudent`：选择学生
- `/wxxcx/platform/serverlist/unBindInfo`：解绑
- `/wxxcx/platform/serverlist/getAppFrontPage`：首页数据

### 任务、路线、成绩

- `/wxxcx/sunrun/getSunrunPaper`：任务和路线
- `/wxxcx/sunrun/getSunrunPaperList`：任务列表
- `/wxxcx/sunrun/getRunBegin`：开始一次跑步
- `/wxxcx/sunrun/sunRunExercises`：提交主成绩
- `/wxxcx/sunrun/getRunPointList`：打卡点/跑步点
- `/wxxcx/sunrun/getRunPointListAbnormal`：异常打卡点轮询
- `/wxxcx/sunrun/checkisshoujidaka`：是否开启手机打卡
- `/wxxcx/sunrun/submitshoujidaka`：手机打卡提交
- `/wxxcx/sunrun/getSunRunFirstConfiguration`：学校首配置
- `/wxxcx/sunrun/getSunrunArch`：成绩档案
- `/wxxcx/sunrun/getTermList`、`getSchoolTerm`、`getSchoolMonthByTerm`：学期和月份
- `/wxxcx/sunrun/selectSunRunDayScantronList`：每日跑步记录
- `/wxxcx/sunrun/getOtherSportInfo`、`submitOtherSport`：其他运动
- `/wxxcx/platform/recrecord/sunRunExercisesDetail`：轨迹详情

### 人脸、摄像头

- `/wxxcx/platform/sunrunFace/selectSunRunStartConfiguration`：起跑人脸/随机抽查配置
- `/wxxcx/platform/sunrunFace/selectSunRunRandomConfiguration`：随机人脸距离配置
- `/wxxcx/platform/sunrunFace/checkFaceStartSunRun`：起跑、终点人脸
- `/wxxcx/platform/sunrunFace/faceMiddleStart`：通知服务端随机抽查开始
- `/wxxcx/platform/sunrunFace/selectFaceMiddleStatus`：是否需要中途抽查
- `/wxxcx/platform/sunrunFace/checkFaceMiddleSunRun`：中途人脸结果
- `/wxxcx/platform/sunrunFace/checkFace`：人脸比对（制证）
- `/wxxcx/platform/sunrunFace/checkFaceSave`：保存人脸底册
- `/wxxcx/platform/sunrunFace/checkFaceAppealSunRun`、`appealSunRunFaceOn`：人脸申诉
- `/wxxcx/platform/sunrunFace/getNoSunRunAppealConfig`：不可申诉配置
- `/wxxcx/platform/sunrunFace/startUpNote`：开跑前服务端提示校验
- `/wxxcx/platform/camera/getCameraConfig`、`getCameraPolling`、`currentTimeMillis`：摄像头杆

### 早操、公告、耐力跑、申诉

- `/wxxcx/platform/mornSign/getMornSignPaper`、`morningExercises`、`getMornSignArchDetail`：早操
- `/wxxcx/platform/note/selectSunRunNote`：公告
- `/wxxcx/endurance/getHomeSummary`、`getScantronResult`、`getFailRecords`：耐力跑
- `/wxxcx/sunrun/checkAppealLimit`、`getAppealList`、`getAppealById`、`submitAppeal`、`submitAppealNew`：申诉
- `/wxxcx/platform/study/save`：视频学习/学习进度
- `/wxxcx/platform/h5/selectAdditionalCardBySnCode`、`uploadFileSunRunScan`：H5 相关

## 7. 客户端风控点小结

- 虚拟定位、模拟器、PC 平台、mumu/virtual 机型检测。
- GPS 精度过滤、速度过滤、飞点丢弃、轨迹补偿、连续样本确认。
- 路线偏离提示、离场自动暂停与结束。
- 起跑人脸、终点人脸、随机中途人脸、摄像头杆抬头检查。
- 暂停次数限制和暂停时长限制。
- 任务时间窗口、起跑位置范围校验。
- 加速度计和陀螺仪数据随成绩上传。
- 成绩提交带设备信息、版本信息，服务端可关联设备。
- 客户端做了很多提示和限制，但服务端仍可通过 `scantronId`、时间、轨迹、人脸结果和传感器数据独立判定。客户端字段不能直接等价为最终成绩。

## 8. 重要结论

1. 这个包的客户端代码不是简单的"打卡上传"，而是一套完整的跑步记录器：定位、插值、风控、离线队列、人脸上传、传感器采集都在客户端实现。
2. 学校差异主要靠后端地址、任务配置和人脸/摄像头开关控制，客户端本身没有写死学校规则。
3. `scantronId` 是每次跑步的会话标识，几乎贯穿开始、人脸、轨迹、提交和详情上传。
4. 最终成绩是否有效仍由服务端决定；客户端主要保证"采集到足够真实且完整的数据"。
5. 包内旧版跑步模块已被新版替代，分析时看 `pages/run/index.js` 对应模块即可，不要误读 `A5908C57...` 的旧逻辑。

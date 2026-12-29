# 龙猫操场 #

仓库：

```
totoro-playground/
- shell/            # 环境模拟
  - README.md
- backend/          # 后端仿真
  - README.md
- client/           # 遥控界面
  - README.md
- docs/
  - api.md          # 三个服务的 HTTP API
  - raw.md          # 页面、接口、风控逻辑说明
  - shell.md        # 模拟环境覆盖
- scripts/
  - extract.py      # 解包脚本
- README.md
```

解包：

```
- app/          # 解密并解包后的原始小程序源码
- packages/     # 原始加密 .wxapkg 文件
```

## 原始代码

> AppID: `wx8e8598deed63f9b1` 当前版本: `75`

小程序更新后包里的模块哈希和代码可能变化，壳子需要重新按新版解包源码调整或验证。

## 环境模拟：咱聊贝壳 shell

模拟了一个真实的手机微信环境，利用 API 修改手机状态。

## 后端仿真：充能面包 backend

接收请求，维护跑步会话并返回模拟响应，调试 API 可读取收到的数据。

## 遥控界面：天线猫猫 client

状态检查和控制的总入口，提供了一个 Web UI 界面用于全局控制。

# 龙猫操场 #

项目分四层：

- 原始代码
- 模拟环境
- 后端仿真
- 遥控界面

仓库：

```
totoro-playground/
- shell/            # wx 模拟环境
  - README.md
- remote/           # 后端仿真
- client/           # 客户端
  - README.md
- docs/
  - api.md          # shell HTTP API
  - raw.md          # 页面、接口、风控逻辑说明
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

## 模拟环境

壳子的用法、输入格式和限制见 [shell/README.md](shell/README.md)。

## 后端仿真

TODO 模拟后端接收消息

## 遥控界面

网页版的 shell 状态检查和控制入口，用法见 [remote/README.md](remote/README.md)。

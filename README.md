# netease-android

> [!WARNING]
> **本项目完全免费，禁止用于任何商业用途。**
> **本项目为个人独立开源项目，与网易（NetEase）及各渠道平台官方均无任何关联。**

在不越狱、不修改 IPA、不重签名客户端的前提下，通过 **Quantumult X**、**Shadowrocket**、**Loon** 或 **ProxyPin**（免费）规则，使 iOS 原版网易客户端切换登录**安卓官服**或**第三方安卓渠道服**（免登录官服账号），并通用开启网易 MPay 原生扫码登录。

## 支持范围

| 游戏 | Game ID | 支持模式 |
| --- | --- | --- |
| **《光·遇》国服** | `ma75` | 网易官服iOS（默认）、网易官服安卓、4399、B 站、华为、荣耀、VIVO（支持小号切换）、OPPO（支持小号切换）、应用宝（微信 / QQ）、九游（短信登录） |
| **《明日之后》国服** | `g66` | 网易官服iOS（默认）、网易官服安卓、4399、华为、荣耀、VIVO（支持小号切换）、OPPO（支持小号切换）、应用宝（微信 / QQ） |
| **《第五人格》国服** | `h55` | 网易官服iOS（默认）、网易官服安卓、4399、B 站、华为、荣耀、VIVO（支持小号切换）、OPPO（支持小号切换）、应用宝（微信 / QQ）、九游（短信登录）、一号玩家（短信登录） |
| **《阴阳师》国服** | `g37` | 网易官服iOS（默认）、网易官服安卓、4399、B 站、华为、荣耀、VIVO（支持小号切换）、OPPO（支持小号切换）、应用宝（微信 / QQ） |
| **《蛋仔派对》国服** | `u5` | 网易官服iOS（默认）、网易官服安卓、4399、华为、荣耀、VIVO（支持小号切换）、OPPO（支持小号切换）、应用宝（微信 / QQ） |
| **《实况足球》国服** | `ma78` | 网易官服iOS（默认）、网易官服安卓、华为、荣耀、VIVO（支持小号切换）、九游（短信登录） |
| **其他网易 MPay 游戏** | 通用 | 强制开启原生「扫码登录」入口 |

## Quantumult X 配置

1. 在 **设置 -> MitM** 中生成、安装并前往 iOS `设置 -> 通用 -> 关于本机 -> 证书信任设置` 信任根证书。
2. 在 **设置 -> 重写 -> 引用 -> `+`** 中添加以下任一订阅链接：
   - **GitHub**：
     ```text
     https://raw.githubusercontent.com/Naptila/netease-android/main/quantumultx/netease-ios-all-channels.conf
     ```
   - **国内镜像**：
     ```text
     https://dl.naptila.cc/netease/quantumultx/netease-ios-all-channels.conf
     ```
3. 开启 **MitM** 与 **重写** 总开关。

## Shadowrocket 配置

1. 在 **配置 -> 当前配置 `(i)` -> HTTPS 解密** 中开启开关，生成、安装并在 iOS 证书信任设置中信任 CA 证书。
2. 在 **配置 -> 模块 -> `+`** 中添加并启用以下任一模块链接：
   - **GitHub**：
     ```text
     https://raw.githubusercontent.com/Naptila/netease-android/main/shadowrocket/netease-ios-all-channels.sgmodule
     ```
   - **国内镜像**：
     ```text
     https://dl.naptila.cc/netease/shadowrocket/netease-ios-all-channels.sgmodule
     ```
3. 首页 **「全局路由」** 建议设为 **直连**（首次拉取远程模块与脚本缓存后即可全程直连）。

## Loon 配置

1. 在 **配置 -> 证书管理** 中生成、安装并前往 iOS `设置 -> 通用 -> 关于本机 -> 证书信任设置` 信任 CA 证书，并开启 **MITM** 与 **脚本** 开关。
2. 在 **配置 -> 插件 -> `+`** 中添加并启用以下任一插件链接：
   - **GitHub**：
     ```text
     https://raw.githubusercontent.com/Naptila/netease-android/main/loon/netease-ios-all-channels.plugin
     ```
   - **国内镜像**：
     ```text
     https://dl.naptila.cc/netease/loon/netease-ios-all-channels.plugin
     ```

## ProxyPin 配置（免费）

1. 在 App Store 下载安装 **ProxyPin**（国区可免费下载）。
2. 打开 ProxyPin，在底部 **设置 -> HTTPS 代理** 中开启开关，安装根证书并前往 iOS `设置 -> 通用 -> 关于本机 -> 证书信任设置` 信任该证书。
3. 使用 Safari 下载以下任一脚本配置文件（保存到「文件」）：
   - **GitHub**：
     ```text
     https://raw.githubusercontent.com/Naptila/netease-android/main/proxypin/netease-ios-all-channels.json
     ```
   - **国内镜像**：
     ```text
     https://dl.naptila.cc/netease/proxypin/netease-ios-all-channels.json
     ```
4. 在底部 **配置 -> 脚本**（或左上角抽屉菜单 -> **脚本**）中开启 **启用脚本工具**，点击 **导入** 选择刚下载的 `netease-ios-all-channels.json` 并确认该脚本已开启。

## 使用方法

1. 开启（或重连）Quantumult X / Shadowrocket / Loon / ProxyPin。
2. 用 **Safari** 打开控制面板，顶部选择游戏并切换模式或完成对应渠道登录：
   ```text
   https://mgbsdk.matrix.netease.com/netease-panel
   ```
3. 彻底划掉游戏后台并重新打开：
   - **网易官服iOS（默认）**：保留原生 iOS 端登录，不改写平台。
   - **网易官服安卓**：在面板切换为 **「网易官服安卓」** 后，正常登录网易官服账号即可进入安卓官服；使用游戏内「扫码登录」扫第三方安卓渠道服也会自动切安卓。
   - **第三方安卓渠道服**：在面板选择对应渠道并添加账号（每个渠道支持保存与一键切换多个账号），游戏登录页点击 **「渠道服秒登(扫码)」** 即可免官服号进服。
   - **记住扫码账号（可选）**：在面板顶部开启 **「记住扫码账号」** 后，原生扫码登录会持久化保存账号，下次重启游戏免扫码（对所有网易 MPay 游戏生效）。
4. 游玩期间请保持代理工具开启（网易与国内域名均走直连，不消耗节点流量；关闭后渠道服二次鉴权或重启登录会失败）。

> [!IMPORTANT]
> 请勿在安卓官服或第三方渠道服模式下通过 iOS App Store 进行游戏内充值，充值请使用安卓端或对应渠道官方充值入口。

## 致谢

- 本项目中第三方安卓渠道服的相关参数与登录协议参考自开源项目 [idv-login](https://github.com/KKeygen/idv-login)，特此致谢。

## 协议与免责声明

- 基于 **GNU GPL v3.0** 协议开源，详见 [LICENSE](LICENSE)。
- 本项目与网易及 4399、哔哩哔哩、华为、荣耀、VIVO、OPPO、应用宝、九游等各渠道官方均无任何隶属、合作或授权关系。
- 渠道登录凭据仅保存在本地代理工具存储（`netease_ios_all_channels`）中，可随时在控制面板点击账号右侧 `×` 移除；所有请求直连官方与渠道接口，使用风险由使用者自行承担。

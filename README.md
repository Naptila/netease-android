# netease-android

> [!WARNING]
> **本项目完全免费，禁止用于任何商业用途。**<br>
> **本项目为个人独立开源项目，与网易（NetEase）及各渠道平台官方均无任何关联。**<br>
> **安全提示：请务必仅从本仓库或下方列出的官方镜像获取配置与脚本，切勿使用他人转发、网盘/群文件或付费购买的魔改脚本，详见 [账号安全与防盗号建议](#账号安全与防盗号建议)。**

在不越狱、不修改 IPA、不重签名客户端的前提下，通过 **Quantumult X**、**Shadowrocket**、**Loon** 或 **ProxyPin**（免费）规则，使 iOS 原版网易客户端切换登录**安卓官服**或**第三方安卓渠道服**（免登录官服账号），并通用开启网易 MPay 原生扫码登录。

## 支持范围

| 游戏 | Game ID | 支持模式 |
| --- | --- | --- |
| **《光·遇》国服** | `ma75` | 网易官服iOS（默认）、网易官服安卓、4399、B 站、华为、荣耀、VIVO（支持小号切换）、OPPO（支持小号切换）、应用宝（微信 / QQ）、九游（短信登录）、233 乐园 |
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

1. **先开启（或重连）** Quantumult X / Shadowrocket / Loon / ProxyPin，再打开游戏。
   > 如果开启代理工具前游戏已在后台运行，请先**彻底划掉游戏后台并重新打开**，否则可能出现「扫码登录」无法拉出或规则不生效的问题。
2. 用 **Safari** 打开控制面板，顶部选择游戏并切换模式或完成对应渠道登录（也可直接点击面板中的 **「打开游戏 ↗」** 跳转对应游戏）：
   ```text
   https://mgbsdk.matrix.netease.com/netease-panel
   ```
3. 返回游戏登录（保持代理工具运行的情况下，在面板换号或切换模式一般无需划掉后台重启，在游戏内重新登录即可；如状态未刷新再划掉后台重开）：
   - **网易官服iOS（默认）**：保留原生 iOS 端登录，不改写平台。
   - **网易官服安卓**：在面板切换为 **「网易官服安卓」** 后，正常登录网易官服账号即可进入安卓官服；使用游戏内「扫码登录」扫第三方安卓渠道服也会自动切安卓。
   - **第三方安卓渠道服**：在面板选择对应渠道并添加账号（每个渠道支持保存与一键切换多个账号），游戏登录页点击 **「渠道服秒登(扫码)」** 或 **「扫码登录」** 即可免官服号进服（未重启游戏直接返回时，按钮名称可能仍显示为「扫码登录」，直接点击同样生效）。
   - **记住扫码账号（可选）**：在面板顶部开启 **「记住扫码账号」** 后，原生扫码登录会持久化保存账号，下次重启游戏免扫码（对所有网易 MPay 游戏生效）。
4. 游玩期间请保持代理工具开启（网易与国内域名均走直连，不消耗节点流量；关闭后渠道服二次鉴权或重启登录会失败）。

> [!IMPORTANT]
> 请勿在安卓官服或第三方渠道服模式下通过 iOS App Store 进行游戏内充值，充值请使用安卓端或对应渠道官方充值入口。

## 账号安全与防盗号建议

> [!CAUTION]
> 代理脚本在开启 HTTPS 解密（MitM）后可以读取并改写命中域名的登录请求。一旦导入被他人篡改、植入窃密代码的恶意脚本，你的渠道账号登录态（Token / Cookie / 会话凭据）可能会被静默外发，从而导致**账号被盗**。使用前请务必注意以下事项：

1. **只从官方唯一可信来源获取规则与脚本**
   - 本项目仅通过 GitHub 仓库（`https://github.com/Naptila/netease-android` / `https://raw.githubusercontent.com/Naptila/netease-android/...`）与唯一国内镜像（`https://dl.naptila.cc/netease/...`）发布。
   - **切勿**导入或购买来自闲鱼、贴吧、小红书、B 站私信、QQ/微信群、网盘或第三方搬运站的「打包版 / 整合版 / 懒人版 / 付费版」配置文件或 `.js` 脚本。
2. **有条件推荐自行 Fork 托管**
   - 如果有 GitHub 账号且具备一定动手能力，**推荐先 Fork 本项目到自己的仓库**，核对代码无误后将订阅/配置中的 `raw.githubusercontent.com` 链接替换为自己仓库的地址（或托管到自己可控的存储/镜像），后续拉取上游更新前先对比 Diff 再同步，从源头杜绝脚本被他人篡改的风险。
3. **导入前核对脚本地址与内容**
   - **Quantumult X / Shadowrocket / Loon**：添加远程订阅后，查看配置中的 `script-path` 或重写脚本链接，确认域名严格为 `raw.githubusercontent.com/Naptila/netease-android/`、`dl.naptila.cc/netease/` 或你自己 Fork 的仓库地址，谨防拼写相似的仿冒域名。
   - **ProxyPin（重点警惕）**：ProxyPin 的 `.json` 文件支持**直接内联完整的 `script` 代码**，即使文件名相同，他人发来的文件也可能已被暗中注入盗号逻辑或删除 `remoteUrl`。请务必亲自从上方官方链接或自己 Fork 的仓库下载，不要直接导入别人转发的 `.json` 文件。
   - **核对 MitM 域名**：不要使用附带来源不明脚本、或无故要求开启全局 `*` HTTPS 解密的配置。
4. **保护敏感凭据，不要外发抓包或配置**
   - **切勿**向陌生人发送抓包记录（`.har`、代理请求日志）、本地存储备份或导出后的个人配置，这些内容往往包含有效的 `access_token`、`Cookie`、`sessionid` 等登录凭据。
   - 不要轻信「远程帮你配置」「代登」「扫码代上号」等操作。
5. **日常自查与疑似中招后的应急处理**
   - 本项目所有登录请求均**直连**网易官方与对应渠道官方接口，不会向任何第三方服务器上传账号凭据。若在代理工具的请求记录中发现脚本向陌生域名外发数据，请立即停用并删除。
   - 如曾使用过来路不明的脚本或怀疑凭据泄露：
     1. 立即删除不明模块/规则/脚本，并在控制面板中点击账号右侧 `×` 清除本地保存的登录态；
     2. 立即前往对应渠道（华为、荣耀、VIVO、OPPO、B 站、4399、微信/QQ、九游、一号玩家、233 乐园等）及网易官方 App/官网**修改密码**、**踢出异常登录设备**，并开启设备锁或二次验证；
     3. 确认已切换回本仓库官方源后再重新登录。

## 致谢

- 本项目中第三方安卓渠道服的相关参数与登录协议参考自开源项目 [idv-login](https://github.com/KKeygen/idv-login)，特此致谢。

## 协议与免责声明

- 基于 **GNU GPL v3.0** 协议开源，详见 [LICENSE](LICENSE)。
- 本项目与网易及 4399、哔哩哔哩、华为、荣耀、VIVO、OPPO、应用宝、九游、一号玩家、233 乐园等各渠道官方均无任何隶属、合作或授权关系。
- 渠道登录凭据仅保存在本地代理工具存储（`netease_ios_all_channels`）中，可随时在控制面板点击账号右侧 `×` 移除；所有请求直连官方与渠道接口，使用风险由使用者自行承担。

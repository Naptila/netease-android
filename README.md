# netease-android

> [!WARNING]
> **本项目仅作个人留存，请勿搬运至 B 站、小红书等平台或用于任何商业用途。**

在不越狱、不修改 IPA、不重签名客户端、不依赖电脑端代理的前提下，通过 **Quantumult X** 或 **Shadowrocket** 拦截并改写登录阶段平台参数，使 iOS 原版客户端登录同一官服账号下的**安卓角色**。

仓库当前配置适用于 **《光·遇》国服官服账号**（两款代理工具均已实机测试通过）。

---

## 目录

- [项目结构](#项目结构)
- [模式说明](#模式说明)
- [Quantumult X 配置教程](#quantumult-x-配置教程)
  - [1. 放入脚本文件](#1-放入脚本文件)
  - [2. 配置 MitM（HTTPS 解密）](#2-配置-mitmhttps-解密)
  - [3. 添加重写规则](#3-添加重写规则)
- [Shadowrocket 配置教程](#shadowrocket-配置教程)
  - [1. 检查全局路由与 HTTPS 解密](#1-检查全局路由与-https-解密)
  - [2. 在配置中添加两条脚本规则](#2-在配置中添加两条脚本规则)
- [登录验证与切回 iOS 角色](#登录验证与切回-ios-角色)
- [常见问题排查](#常见问题排查)
- [开源协议与免责声明](#开源协议与免责声明)

---

## 项目结构

```text
netease-android/
├── quantumultx/
│   └── netease-ios-to-android.js   # Quantumult X 专用脚本（单阶段 script-analyze-echo-response）
├── shadowrocket/
│   └── netease-ios-to-android.js   # Shadowrocket 专用脚本（双阶段 http-request + http-response）
├── LICENSE                         # GNU GPL v3.0 开源协议
└── README.md                       # 双端图形界面配置说明
```

| 文件 | 适用工具 | 说明 |
| --- | --- | --- |
| [quantumultx/netease-ios-to-android.js](quantumultx/netease-ios-to-android.js) | Quantumult X | 单阶段转发与响应回填，零外部依赖，静默运行 |
| [shadowrocket/netease-ios-to-android.js](shadowrocket/netease-ios-to-android.js) | Shadowrocket | 双阶段请求改写与响应回填，零外部依赖，静默运行 |

---

## 模式说明

脚本需要同时处理**登录请求**与对应的**登录响应**才能使客户端完整切换至安卓角色，两款工具因此采用各自的配对模式：

- **Quantumult X（`script-analyze-echo-response`）**：单条规则即可在同一次脚本执行中接收完整请求体、转发请求并处理对应的响应（不能替换为 `script-request-body`、`script-response-body` 或普通 `script-echo-response`）。
- **Shadowrocket（`http-request` + `http-response`）**：需同时添加请求与响应两条脚本规则（均开启 **「需要正文」**）并指向同一份脚本文件，由请求与响应两个阶段配合完成改写。

---

## Quantumult X 配置教程

### 1. 放入脚本文件

下载 [quantumultx/netease-ios-to-android.js](quantumultx/netease-ios-to-android.js)，打开 iOS **「文件」** App，将其放入 Quantumult X 当前使用的 `Scripts` 目录：

- **开启了 iCloud 云盘同步**：`iCloud 云盘 / Quantumult X / Scripts / netease-ios-to-android.js`
- **未开启 iCloud（仅本地存储）**：`我的 iPhone / Quantumult X / Scripts / netease-ios-to-android.js`

> 请确认文件名与后缀完整为 `netease-ios-to-android.js`，不要被系统自动加上 `.txt`。

### 2. 配置 MitM（HTTPS 解密）

1. 打开 Quantumult X，点击右下角**风车图标**进入设置页，向下滑动找到 **MitM**。
2. **首次配置证书**：点击 **生成证书** -> **配置证书** 下载描述文件；前往 iOS `设置 -> 已下载描述文件` 安装，再到 `设置 -> 通用 -> 关于本机 -> 证书信任设置` 中勾选信任 Quantumult X 根证书。
3. 在 **主机名（Hostname）** 中新增：
   ```text
   mgbsdk.matrix.netease.com
   ```
4. 确保设置页中的 **MitM** 总开关已开启。

### 3. 添加重写规则

1. 在设置页进入 **重写（Rewrite）** -> **规则列表** -> 点击右上角 **`+`** 号添加：
   - **匹配表达式（URL 正则）**：
     ```text
     ^https://mgbsdk\.matrix\.netease\.com/[a-z0-9_]+/sdk/uni_sauth(?:\?.*)?$
     ```
   - **重写类型**：`script-analyze-echo-response`
   - **脚本路径**：`netease-ios-to-android.js`
2. 保存并确保 **重写** 总开关已开启。

---

## Shadowrocket 配置教程

> [!IMPORTANT]
> 请直接在当前使用的配置中通过图形界面添加脚本规则，**不要使用本地模块（Module）引用本地 JS 文件**（受 iOS VPN 隧道扩展沙盒限制，本地模块往往无法读取外部目录中的本地脚本文件）。

### 1. 检查全局路由与 HTTPS 解密

1. 打开 Shadowrocket 首页，确认 **「全局路由」** 已设为 **配置**（设为「代理」或「直连」不会执行脚本规则）。
2. 点击底部 **「配置」** -> 点击当前正在使用的配置文件右侧的 **`(i)`** 进入配置详情：
   - 点进 **「HTTPS 解密」**，开启 **HTTPS 解密** 开关。
   - **首次使用解密**：点击 **生成新的 CA 证书** 并按提示安装描述文件，随后前往 iOS `设置 -> 通用 -> 关于本机 -> 证书信任设置` 开启该证书的完全信任开关。
   - 在同一页的 **「主机名」** 中添加：
     ```text
     mgbsdk.matrix.netease.com
     ```
   - 返回上一级配置详情页。

### 2. 在配置中添加两条脚本规则

在刚才的配置详情页点进 **「脚本」**，点击右上角 **`+`** 依次添加以下两条规则：

1. **第一条规则（拦截并改写请求）**：
   - **类型**：`http-request`
   - **需要正文**：**开启**
   - **匹配**：
     ```text
     ^https://mgbsdk\.matrix\.netease\.com/[a-z0-9_]+/sdk/uni_sauth(?:\?.*)?$
     ```
   - 点击 **「编辑脚本」**，将 [shadowrocket/netease-ios-to-android.js](shadowrocket/netease-ios-to-android.js) 的完整代码粘贴进去并点击右上角保存（小火箭会自动将脚本保存到隧道沙盒目录并填好路径）。
   - 保存该条规则。

2. **第二条规则（回填响应属性）**：
   - **类型**：`http-response`
   - **需要正文**：**开启**
   - **匹配**：
     ```text
     ^https://mgbsdk\.matrix\.netease\.com/[a-z0-9_]+/sdk/uni_sauth(?:\?.*)?$
     ```
   - **脚本路径**：直接选择第一条规则保存的同一个 `.js` 脚本文件。
   - 保存该条规则。

3. 退回配置详情页点击右上角 **完成** 保存配置。

---

## 登录验证与切回 iOS 角色

1. 开启（或断开并重新连接一次）Quantumult X / Shadowrocket VPN 隧道，使最新配置与脚本生效。
2. **从 iOS 后台彻底上滑关闭游戏**，然后重新启动《光·遇》。
3. 使用你的**官服账号**完成登录：
   - 若游戏启动后自动静默复用了旧登录态而未触发登录认证请求，请在游戏登录界面或设置内手动点击**切换账号 / 重新登录**触发一次登录。
4. 进入游戏后核对角色进度与物品是否为你的安卓官服角色。

**如何恢复登录原本的 iOS 角色：**
- 在 Quantumult X 或 Shadowrocket 中关闭上述重写/脚本规则 -> 彻底划掉游戏后台 -> 重新启动游戏并在账号界面重新触发一次登录即可。

---

## 常见问题排查

1. **开启规则后登录，进入的仍然是 iOS 角色？**
   - **iOS 根证书信任**：检查 `设置 -> 通用 -> 关于本机 -> 证书信任设置` 中是否已开启对应代理工具根证书的完全信任开关（仅安装描述文件未开启根信任会导致 HTTPS 解密失败）。
   - **MitM 主机名与总开关**：确认 `mgbsdk.matrix.netease.com` 已加入解密主机名列表，且 HTTPS 解密 / 重写开关均已打开。
   - **工具专属易错项**：
     - **Quantumult X**：重写类型必须为 `script-analyze-echo-response`。
     - **Shadowrocket**：首页「全局路由」必须选 **配置**；必须在配置文件中直接添加 `http-request` 和 `http-response` **两条**规则且均开启 **「需要正文」**（不要用本地模块引用外部本地文件）。
   - **会话缓存**：若游戏启动后直接静默复用旧会话而未重新触发登录请求，请在游戏内手动退出当前账号并重新登录一次。
   - **游戏版本更新**：若客户端大版本更新后调整了签名参数，脚本会自动降级为不改写原样透传，不会发送异常请求。

2. **点击登录时提示网络异常或返回 `502`？**
   - 请确认当前网络可正常访问 `mgbsdk.matrix.netease.com`（建议对该认证域名走 `DIRECT` 直连策略，避免代理节点抖动导致认证超时）。
   - 确认未同时开启针对同一 URL 的其他冲突重写规则。

---

## 开源协议与免责声明

- **使用限制**：**本项目仅作个人留存，请勿搬运至 B 站、小红书等平台或用于任何商业用途。**
- **开源协议**：本项目基于 **GNU General Public License v3.0（GPL-3.0）** 发布，完整条款见 [LICENSE](LICENSE)。
- **无凭据留存**：
  - Quantumult X 脚本全程仅在单次转发的内存上下文中处理数据，不调用 `$prefs`、不写本地文件。
  - Shadowrocket 脚本在请求与响应之间仅创建最长 30 秒生命周期的瞬时配对槽位，响应到达瞬间即自动清空删除，不持久化留存任何账号或会话数据。
  - 两份脚本均为纯静默运行，不会向目标认证域名以外的任何地址发送数据。
- **使用风险自负**：本项目与游戏官方无关，请在遵守游戏用户协议的前提下自行评估使用风险。

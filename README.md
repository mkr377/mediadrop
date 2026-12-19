# MediaDrop（X / Instagram / TikTok 纯官方直连无水印下载器）

## 核心架构
采用 **「轻量原生壳 + 双端共享 `web/` 核心 + 本地免重编热更新」**：
- **零第三方中转接口**：所有请求均由 App 原生网络层直接访问 X / Instagram / TikTok 官方域名，不经过任何第三方解析站。
- **Android 端**：纯原生 Java + Python `build.py`（无 Gradle / RN），几秒直出约 41 KB APK。
- **iOS 端**：纯原生 Swift（`WKWebView` + `Photos` + `URLSession`）+ GitHub Actions 一键编译 `.ipa`。**只需要在 GitHub 编译安装一次 `.ipa`**，后续修改解析逻辑或界面只需改本地 `web/` 代码即可热同步到手机，无需再上 GitHub 重编！

## 官方直连解析说明
- **TikTok**：原生展开短链（`vm.tiktok.com` / `vt.tiktok.com`）→ 直抓官方视频页 `__UNIVERSAL_DATA_FOR_REHYDRATION__` / `SIGI_STATE`，提取 `playAddr` / `bitrateInfo` 无水印高清流并透传官方 `Set-Cookie` 下载。
- **X / Twitter**：直调官方 `api.x.com/1.1/guest/activate.json` 获取 Guest Token → 直连官方 `TweetResultByRestId` GraphQL 提取最高码率 MP4 / 原图（可选在设置中填写仅存本机的官方 Cookie）。
- **Instagram**：优先直调官方 `api/v1/media/{mediaId}/info/`（携带本机 Cookie）及官方 Embed / 帖子页内嵌 JSON。由于 Instagram 官方已拦截多数免登直访（登录墙），如需稳定解析，请在 App 右上角「设置」中粘贴自己的 Instagram Cookie（**仅存设备本机，不上传任何第三方**）。

## 快速使用

### 1. Android 打包（已验证）
```powershell
python android/tools/build.py
```
产物：`android/dist/MediaDrop-1.0.0.apk`

### 2. iOS 首次编译 `.ipa`（只需这一次！）
1. 将本仓库推到你的 GitHub 仓库（公开或私有均可）。
2. 打开仓库 → **Actions** → 选择 **Build iOS IPA (Unsigned)** → **Run workflow**。
3. 等待完成，下载产物 `MediaDrop-iOS-unsigned-ipa` 中的 `MediaDrop-unsigned.ipa`。
4. 用 AltStore / SideStore / TrollStore 安装到 iPhone。

### 3. 以后改代码：双端免重编热更新
```powershell
python tools/dev_server.py
```
1. 控制台会打印类似 `http://192.168.1.10:8787` 的局域网地址。
2. 打开手机上的 MediaDrop → 右上角 **设置** → 填入该地址。
3. 点击 **同步更新到本地**（拉取最新 `web/` 存入手机沙盒并重载，离线可用）或 **直连实时调试**。
4. 如需回退，随时点击 **恢复内置版**。

## 目录结构
- `web/`：双端共享界面、桥接适配与三平台官方直连解析引擎
- `android/`：Android 纯原生轻量壳及秒编脚本
- `ios/`：iOS 纯原生 Swift 轻量壳与 XcodeGen 配置
- `.github/workflows/build-ios-ipa.yml`：GitHub Actions 编译未签名 `.ipa`
- `tools/dev_server.py`：本地热更新与实时调试服务

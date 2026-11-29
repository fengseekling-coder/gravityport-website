# GravityPort Web Capture（浏览器扩展）

这个目录保存扩展的发布说明。

- 当前扩展的源码在 App 仓库：[extensions/chatgpt-web-capture](https://github.com/fengseekling-coder/gravityport/tree/main/extensions/chatgpt-web-capture)。
- 隐私说明：App 仓库的 [PRIVACY.md](https://github.com/fengseekling-coder/gravityport/blob/main/PRIVACY.md) 和[官网隐私页](https://gravityport.azhuilab.com/privacy/)。

扩展只随 GravityPort App 提供，官网不单独提供扩展包（2026-11-28 起）。官网下载区的扩展卡片指向首页的安装步骤。

## 安装

0.3.11 起 GravityPort 自带扩展，从 App 的文件夹加载一次，以后跟随 App 自动更新：

1. 打开 GravityPort，在「设置 → 连接」里点「复制位置」。
2. Chrome / Chromium 打开 `chrome://extensions`，开启「开发者模式」。
3. 选择「加载已解压的扩展程序」，选这个文件夹（Mac 上在选择窗口按 /，粘贴位置）。
4. 扩展会自动连接 GravityPort，第一次连接时在 GravityPort 里点「允许连接」。在扩展设置里打开「自动收录」，点「保存」，再点「测试连接」确认。

扩展只连接本机 `127.0.0.1` 或 `localhost`，不要把 GravityPort 的 `43517` 端口暴露到公网。从源码运行 GravityPort 时没有自带扩展，直接加载 App 仓库里的 `extensions/chatgpt-web-capture`。

## 发布新版本

扩展随 App 一起发布，官网这边不需要任何操作。2026-11-28 之前发布到 R2 的扩展包（`downloads/GravityPort-Web-Capture-*.zip`）仍留在 R2 上，旧链接可以继续访问，但官网不再链接它们。

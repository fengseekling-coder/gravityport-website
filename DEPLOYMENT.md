# GravityPort 官网部署说明

旧服务器已于 2026-10-29 停用，官网、下载、软件内更新和反馈全部在 Cloudflare 上。本文只讲现在的结构和日常操作。

## 1. 结构总表

| 地址 | 由谁供应 | 说明 |
| --- | --- | --- |
| `gravityport.azhuilab.com` 的官网页面 | Cloudflare Pages 项目 `gravityport-site` | `pages/build.mjs` 按白名单打包，合并到 `main` 后由 Actions 部署 |
| `/releases/*`、`/downloads/*`（两个域名） | Worker `gp-edge`（`workers/edge/`） | 读 R2 桶 `gravityport-releases`；下载和访问计数写 D1 `gp-stats` |
| `/api/*`（两个域名） | Worker `gp-api`（`workers/api/`） | 反馈 `/api/feedback`，Pinterest 中转；反馈存 D1 `gp-feedback` |
| `mosa.azhuilab.com` 的其余路径 | Worker `gp-edge` | 旧域名首页显示域名迁移说明 |
| `mosa.azhuilab.com/admin/*` 后台 | Worker `gp-edge` 加 Cloudflare Access | Access 只放开发者本人邮箱；反馈接口 `/admin/feedback*.json` 由 `gp-api` 处理，同样套 Access |
| 桌面包和更新清单 | R2 桶 `gravityport-releases` | `downloads/` 放安装包，`releases/gravityport/latest.json` 是更新清单 |

## 2. 改官网文字、样式或脚本

1. 改仓库根目录下的文件，开 PR，合并到 `main`。Actions 会自动部署到 Pages。
2. 新增根目录文件或目录时，必须在 `pages/build.mjs` 的白名单（公开）或不发布名单（仓库内）里登记。登记不了的根目录条目会让打包失败。
3. 响应头（包括 CSP）写在 `pages/_headers`。官网有 CSP，不要写内联脚本和内联样式。
4. 本仓库是公开的，合并即上线。提交内容按公开对待。
5. 测试：`npm test --prefix pages`。

## 3. 改 Worker（gp-edge、gp-api）

Worker 不随 Actions 部署。合并后要手动部署，令牌只放在本机环境变量 `CLOUDFLARE_API_TOKEN` 里，不写进仓库。

启用 Windows 卸载统计前，先在生产 `gp-stats` 应用 `workers/edge/migrations/0005_windows_uninstalls.sql`，再部署 `gp-edge`。该迁移可重复执行。新版 Windows 安装包发布后开始接收卸载回报。

```bash
cd workers/edge
npm ci
npm run build:assets
npx wrangler deploy
```

```bash
cd workers/api
npm ci
npx wrangler deploy
```

- `gp-api` 的 Pinterest App Secret 用 `npx wrangler secret put PINTEREST_APP_SECRET` 设置，不进仓库。
- `wrangler.toml` 的 `[vars]` 里有 Access 的两项配置（团队域名和应用受众），任一为空时后台会拒绝所有请求，这是有意设计，不要留空。
- 测试：`npm test --prefix workers/edge`、`npm test --prefix workers/api`。

## 4. 发桌面版

发版脚本是 `scripts/publish-desktop-release.sh`，只发布到 R2。

- 本机监控由 `scripts/install-release-monitor.sh` 安装（launchd）。它读取本机的 `~/.config/mosa/release.env`，这个文件不进仓库。
- R2 相关配置：`MOSA_RELEASE_TARGETS` 不设或设为 `r2`；`MOSA_RELEASE_R2_ENDPOINT`、`MOSA_RELEASE_R2_BUCKET`（默认 `gravityport-releases`）、`MOSA_RELEASE_R2_ACCESS_KEY_ID`。密钥从 `MOSA_RELEASE_R2_SECRET_ACCESS_KEY` 或钥匙串条目 `gravityport-r2-release` 读取。`MOSA_RELEASE_TARGETS` 设成其他值会直接报错，因为旧服务器已停用。
- 产品：`MOSA_RELEASE_PRODUCT=GravityPort`（不设也是 GravityPort）。`MOSA` 是冻结的旧更新源，不再发布。
- 新版本必须带发版说明：`MOSA_RELEASE_NOTES_ZH` 和 `MOSA_RELEASE_NOTES_EN` 都要有内容，缺一个就直接失败。同版本重跑是空操作，降级会被跳过。
- 只校验不上传：`scripts/publish-desktop-release.sh --dry-run`。

发布顺序：先把安装包传到 R2 并核对大小，再确认清单里引用的文件都已存在，然后把旧清单备份到 `releases/gravityport/history/`，最后替换 `releases/gravityport/latest.json`。R2 上只保留最新四个完整的桌面版本，旧扩展包和不成对的文件不会被清理；`--dry-run` 预览的清理名单已把本次要上传的版本算在内，与正式发布实际删除的一致，正式发布会逐个记下删除的文件。

官网侧的版本号（`site-config.js` 三段兜底下载、两个首页的 site-config 缓存号）用一条命令改齐并重建英文页：`node scripts/site-release-prepare.mjs --app <版本> [--tag <YYYYMMDD>]`；合并前用 `node scripts/site-release-prepare.mjs --check` 核对一致性，测试也会查这条。`--check` 同时对照 `origin/main`（可用 `--base <ref>` 指定）检查缓存号：页面以 `?v=` 引用的文件（如 `site/strings.js`、`site/press.css`）内容改了，引用它的每个页面都要换新缓存号，英文页随后用 `node scripts/build-en-page.mjs` 重建。

### Intel（x64）Mac 包怎么发

Intel 包是可选的，但一旦这个版本决定带 Intel 包，两个文件都要有：

- 来源：环境变量 `MOSA_RELEASE_MAC_X64_ZIP`、`MOSA_RELEASE_MAC_X64_DMG`，或默认目录 `<gravityport 仓库>/out/make/update/darwin/x64/`、`<gravityport 仓库>/out/make/dmg/darwin/x64/`（文件名 `GravityPort-darwin-x64-<版本>.zip` / `.dmg`）。显式指定的文件不存在会直接报错。
- 有 Intel ZIP 就写进清单的 `platforms.macosX64`（和苹果芯片条目同结构）；Intel DMG 只做 `hdiutil verify` 和文件名核对，不进清单。
- 监控等待：同一版本只要出现了任一 Intel 文件，就等 Intel 的 ZIP 和 DMG 都写完、大小稳定再发。完全不出现 Intel 文件时照旧只发苹果芯片版。
- 强制开关：发 Intel 的版本要设 `MOSA_RELEASE_REQUIRE_MAC_X64=1`，缺 Intel ZIP 或 DMG 任何一个都会报错退出，防止漏发。设成其他值也会报错。
- Intel 文件的 SHA-256 会拼进防重复发布的 `release_signature`：Intel 包重打包后即使苹果芯片包没变也会重新发布。
- 清理：一个版本的 Intel 文件跟着这个版本一起保留、一起清理；当前版本的 Intel 文件不会被清。
- 只有 Intel 包、没有苹果芯片包：报错退出，不会发布。

浏览器扩展只随 App 提供（2026-11-28 起），官网不再放扩展包，仓库也不再有 `downloads/` 目录。此前同步到 R2 的旧扩展包留在 R2 上，旧链接仍可访问。

## 5. 统计和反馈

- 统计：D1 `gp-stats`，记录安装、日活、下载和网页访问计数。`gp-edge` 每天 UTC 11:17 运行一次维护任务。
- 反馈：D1 `gp-feedback`（表 `feedback`），由 `gp-api` 写入，不保存连接 IP。
- 删除单条反馈（不可恢复，先确认 `id`）：

```bash
cd workers/api
npx wrangler d1 execute gp-feedback --remote --command "DELETE FROM feedback WHERE id = '替换为目标 id'"
```

- 后台：`https://mosa.azhuilab.com/admin/` 由 Cloudflare Access 放行，只允许开发者本人邮箱。反馈页是 `/admin/feedback.html`。后台只读，接口只接受 GET。

## 6. 回退

- 官网：在 Cloudflare 后台打开 Pages 项目 `gravityport-site`，回滚到上一次部署。也可以 revert 那次提交再合并。
- 更新清单：在 R2 的 `releases/gravityport/history/` 里找到要恢复的备份，再把它写回 `releases/gravityport/latest.json`：

```bash
npx wrangler r2 object put gravityport-releases/releases/gravityport/latest.json --file 备份文件路径 --remote
```

- Worker：在对应目录下用 `npx wrangler rollback` 回到上一版本。

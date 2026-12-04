# 八款试玩站的发布方式

在此目录运行命令。主页、八款 Web 游戏、二十四段实录及十六个原生安装包都随静态目录 `dist/` 交付。整站无运行时后端，站内反馈只在玩家点击时复制到剪贴板。可把 `dist/` 放到另一个目录或另一台机器。

## 本地启动

```sh
cd /Users/gray/Projects/games/showcase && python3 serve.py
```

访问 [本地试玩站](http://127.0.0.1:8765/)。端口被占用时用 `python3 serve.py --port 8766`。首次缺少 `dist/` 时脚本会从八款游戏工程构建。游戏更新后运行 `python3 build.py --zip` 重建目录和整站 itch.io 压缩包。也可直接在另一台机器的 `dist/` 中运行 `python3 -m http.server 8765 --bind 127.0.0.1`。所有试玩入口都指向具体的 `play/编号/index.html`，部署在项目子路径也可打开。

## Cloudflare Pages

准备一个 Direct Upload 类型的 Pages 项目，下面用 `my-indie-playroom` 作示例名称。第一次在当前机器执行登录；第一次新建项目执行第二行，已有同名直传项目可直接部署。

```sh
npx --yes wrangler@4 login
npx --yes wrangler@4 pages project create my-indie-playroom --production-branch main
```

一条命令构建并上传。完成后使用 Wrangler 返回的生产网址。

```sh
python3 build.py && npx --yes wrangler@4 pages deploy dist --project-name my-indie-playroom --branch main
```

Pages 对静态单文件的上限是 25 MiB。构建器会先检查每个发布文件的字节数；大型引擎文件及原生安装包分段分发，无需 R2 或自定义响应头。[直接上传](https://developers.cloudflare.com/pages/get-started/direct-upload/) · [Pages 限额](https://developers.cloudflare.com/pages/platform/limits/)

## GitHub Pages

本站的公开入口已经选用 [试玩放映室](https://thunderxu7-sketch.github.io/indie-playroom/)。八个游戏的源码分别保存在各自私有仓库。本站公开仓库保存站点源码和静态构建，并提供每款的 itch.io 上传包与校验值。

选一个专用仓库，例如 `OWNER/indie-playroom`。免费账户使用公开仓库。准备已配置提交作者的 Git、GitHub CLI 和 rsync，先用 `gh auth login` 登录具有该仓库 Pages 管理及内容写入权限的账户。新仓库可用 `gh repo create OWNER/indie-playroom --public` 创建。

```sh
sh github-pages.sh OWNER/indie-playroom
```

若已构建并验证 `dist/`，可运行 `sh github-pages.sh OWNER/indie-playroom --prebuilt` 发布同一份文件。

脚本构建站点，将纯静态文件提交到专用 `gh-pages` 分支，以分支根目录为 Pages 来源，并打印站点网址。它会识别此前发布的本站并增量更新。首次发布以 GitHub 的 Pages 构建完成为准。站点发布物含 `.nojekyll`，浏览器存档和资源使用各自子路径。[GitHub Pages 建站](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site) · [Pages API](https://docs.github.com/en/rest/pages/pages)

## itch.io

在已有账号下建立项目，例如 `ACCOUNT/indie-playroom`，项目类型选 **HTML**；安装 butler 并运行一次 `butler login`。随后一条命令构建并推送。

```sh
python3 build.py && butler push dist ACCOUNT/indie-playroom:html5 --userversion 1.0
```

第一次推送后，确认对应文件勾选 **This file will be played in the browser**，启用移动适配、全屏入口，按需要设置项目可见范围并保存。合集页有纵向内容，启用 **Scrollbars** 或允许全屏浏览。推荐从点击启动的横屏窗口进入。也可在 itch.io 管理页上传本目录的 `showcase-itch.zip`；重新生成的命令是 `python3 build.py --zip`。构建会检查 itch.io HTML5 默认的解压后 500 MB、1,000 文件和相对路径长度上限。整站直传时直接选择根目录含 `index.html` 的 [showcase-itch.zip](showcase-itch.zip)。各游戏单独上架时使用对应游戏的 `build/web-itch.zip`，压缩包根目录已包含 `index.html`。[HTML5 项目设置与 ZIP 规则](https://itch.io/docs/creators/html5) · [butler 发布命令](https://itch.io/docs/butler/pushing.html)

## 安装包与存档

每个卡片的 Android / macOS 链接打开校验页。浏览器按顺序还原对应原包，验证 SHA-256 后显示「保存文件」。复用相同引擎文件使整站可以放进一个静态发布包。校验需要 HTTPS 或 localhost。玩家点选游戏后首次输入会解锁 Web Audio。各游戏在同一站点使用不同的 IndexedDB 库。浏览器、域名或第三方嵌入的顶层站点改变，或玩家清理站点数据，均可能得到新的存档空间；隐私模式下浏览器也可能限制持久化。

TapTap 试玩备料位于八个项目各自的 `docs/store/`，Android 上传使用同版本 APK。以上远端命令将在执行者的对应账号发布内容，正式店铺审核、域名配置和账号凭据由发布者管理。

## 核对本地交付

`dist/` 的八个 `play/编号/` 子目录各自保留原导出的 Godot JavaScript 和音频 worklet。每款使用独立 IndexedDB 挂载。WASM 和 PCK 由浏览器的 `DecompressionStream("gzip")` 解包。静态资源块有四字节 IPR1 标识，可避免 CDN 将不完整的 gzip 分片作为 HTTP 对象单独解码。保持原样托管 `files/` 即可。

下载页从同源取回 APK、macOS ZIP 的内容块。对于多个 macOS 包内共同的引擎，构建器沿 ZIP 成员边界切块，再引用基准块内逐字节相等的片段；引用保留位偏移以还原原始压缩比特流。浏览器在提供保存按钮前对整个文件计算 SHA-256。切换浏览器语言只改变站内文案。

从八份干净的冻结提交生成清单时，运行以下命令。清单包含工程目录占用、Git 提交、原生包和单款 itch ZIP、原始 Web 导出的逐文件摘要，以及整站 ZIP 与目录摘要。

```sh
python3 build.py --zip
python3 manifest.py
```

当前检查结果见[发行报告](DISTRIBUTION.md)和[机器可读清单](RELEASE_MANIFEST_1.0.json)。如要复核 Chrome 行为，在本地静态服务器上运行验收脚本。需要 Node、Playwright、Chrome，动图逐帧检查另需 Pillow。可通过 `PLAYWRIGHT_MODULE` 指向现有 Playwright 模块。

```sh
node verify.cjs gallery http://127.0.0.1:8765/ checks
node verify.cjs downloads http://127.0.0.1:8765/ checks
node verify.cjs isolation http://127.0.0.1:8765/ checks
python3 verify_media.py dist checks/media.json
```

# PhotoCut 开发指南 · Development

[项目首页](../README.md) · [English overview](../README.en.md) · [Windows 使用指南](windows.md)

## 从源码运行 · Run from source

建议使用 Git、Node.js 24 LTS 和 npm。以下命令会安装锁定版本的依赖，构建前端和本地服务，然后启动 Electron。

Use Git, Node.js 24 LTS and npm. These commands install the locked dependencies, build the UI and local server, and launch Electron.

```sh
git clone https://github.com/git-hubaobao/PhotoCut.git
cd PhotoCut
npm ci
npm run desktop:standalone
```

调试网页界面时可运行 `npm run dev`，打开 [localhost:5173](http://localhost:5173)。Vite 默认将 `/api` 请求转发到本机的 3001 端口。浏览器和桌面版分别保存设置。调试透明浮窗、系统代理或第三方模型服务时，请启动桌面版。

For web development, run `npm run dev` and open [localhost:5173](http://localhost:5173). Vite forwards `/api` to local port 3001 by default. The browser and desktop app store settings separately. Use Electron to test transparent overlays, system proxies and third-party model providers.

## 检查与测试 · Checks and tests

| 命令 / Command | 检查内容 | Coverage |
| --- | --- | --- |
| `npm run typecheck` | TypeScript 类型检查 | TypeScript type checking |
| `npm run test:holo` | 卡片工程、渲染和离线播放器 | Card projects, rendering and offline playback |
| `npm run test:api:mock` | 模拟模型服务、网络请求和桌面 API | Mock provider, network and desktop API tests |

桌面端集成测试需要安装 Chrome。先运行 `npm run build:desktop:app`，再运行 `npm run test:holo:desktop`。测试使用临时用户目录，截图和结果保存在 `artifacts/holo-qa/`。

Desktop integration tests require Chrome. Run `npm run build:desktop:app` followed by `npm run test:holo:desktop`. The tests use a temporary profile and write screenshots and results to `artifacts/holo-qa/`.

## Windows x64 打包 · Windows x64 builds

在 Windows 上退出 PhotoCut 后，按需选择一条命令。安装包命令已包含目录版构建。两条命令都会替换 `release/` 中的程序文件，请将个人工程保存在该目录之外。

Close PhotoCut on Windows and choose one command. The installer command includes the unpacked build. Both commands replace the application files in `release/`, so keep personal projects elsewhere.

| 命令 / Command | 输出 / Output |
| --- | --- |
| `npm run build:desktop:win` | 目录版 / Unpacked app · `release/PhotoCut.exe` |
| `npm run build:installer:win` | NSIS 安装包 / Installer · `artifacts/v<version>.exe` |

安装包文件名中的版本号取自 [package.json](../package.json) 的 `version` 字段。构建脚本只生成本地文件。

The installer filename uses the `version` field in [package.json](../package.json). Both commands build locally with publishing disabled.

<p align="center"><img src="desktop/brand/app-icon.png" width="76" alt="Live 2D Nano"></p>
<h1 align="center">Live 2D Nano</h1>
<p align="center"><b>让一张立绘跟着你转头、眨眼、说话。</b><br>从原画拆层到实时面捕，再把角色放到桌面上。</p>
<p align="center">
  <a href="https://github.com/git-hubaobao/Live-2D-Nano/releases/download/v1.1.0/Live-2D-Nano-Setup-1.1.0-x64.exe"><b>下载 Windows x64 安装包 · v1.1.0</b></a>　·　<a href="https://github.com/git-hubaobao/Live-2D-Nano/releases/latest">最新发布</a>　·　<a href="docs/windows.md">使用指南</a>　·　<a href="README.en.md">English</a>
</p>

<p align="center"><img src="docs/images/hubaobao.gif" width="804" alt="胡爆爆在演示模式下眨眼、惊喜、大笑和害羞的实录拼图"></p>
<p align="center"><sub>胡爆爆 · 厚涂精拆版 v3　/　37 个图层　/　工作台演示模式实录</sub></p>

## 先让胡爆爆动起来

安装后直接打开工作台，不用注册，也不需要 API Key。移动鼠标让胡爆爆跟着看，点底部 **演示 → 表情** 试试「眨眼」或「开心」。想让角色模仿自己，打开 **面捕舱**，允许摄像头访问后，正视镜头点击 **校准**。

![浅色工作台，胡爆爆与头部姿态、眼部视线等实时参数](docs/images/workbench.png)

<table>
<tr><td width="40%" align="center"><img src="docs/images/pet.png" width="235" alt="透明桌宠及底部控制条"></td>
<td>

### 把角色放到桌面上

选择 **主播浮窗 → 一键启动透明桌宠**。主窗口负责面捕和音捕，透明置顶窗口同步动作，不用再开一个摄像头。

- 按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> 切换鼠标穿透，再按一次恢复操作。
- 不想开摄像头？试试光标跟随、预设动作，或只用麦克风驱动口型。
- 录屏时可在浅灰、暗夜、透明和绿幕背景之间切换。

</td></tr></table>

## 换成自己的角色

| 你手上有… | 在哪里开始 | 需要 API Key？ |
| --- | --- | --- |
| 分层 PSD 或本工具导出的运行包 ZIP | **拆分图层 → 本地导入 PSD / ZIP**，检查图层和支点 | 不需要 |
| 一张 PNG、JPG 或 WebP 原画 | **拆分图层**，选快速预览或精细拆件，完成后载入工作台 | AI 拆件需要 |
| 一段角色描述或参考图 | **生成立绘**，先保存满意的原画，再决定是否拆件 | AI 生成需要 |

| 生成立绘 · 支持粘贴参考图 | 拆分图层 · 原画预览与背景处理 |
| :---: | :---: |
| [![生成立绘设置](docs/images/generate.png)](docs/images/generate.png) | [![拆分图层设置](docs/images/decompose.png)](docs/images/decompose.png) |
| 3:4、1:1、2:3；可选 1K、2K、8K | 1K / 2K；背景可自动判断、保留或先去除 |

**调好后再导出。** 用右侧面板检查图层顺序、透明度和物理响应，拖动参数观察转头时的遮挡关系。胡爆爆的前后兜帽、袖子和抽绳均为独立贴图。继续绘制用分层 PSD，保留绑定参数用运行包 ZIP。这里采用自有 WebGL2 渲染器，不导出 Cubism `.moc3`。

![暗色工作台，查看胡爆爆的兜帽前缘、两根抽绳和刘海](docs/images/layers.png)

## API 与隐私

- **本地运行**：内置角色、PSD / ZIP 导入导出、光标、面捕和音捕都可以不配置 AI。面捕使用本地 MediaPipe 模型，摄像头画面不发给图像供应商。
- **按需联网**：在桌面版 **API 设置** 中选择 Google 官方或兼容的第三方站点。AI 请求会将相关描述、参考图或原画发给所选服务，可能产生费用。分辨率和模型能力以供应商实际支持为准。
- **自带密钥**：桌面版使用系统加密能力保存密钥。请只连接可信站点，勿将密钥提交到仓库或贴到 Issue。[查看模型、代理与排错说明 →](docs/windows.md#api)

Windows 安装包未做代码签名。请从 [GitHub Releases](https://github.com/git-hubaobao/Live-2D-Nano/releases) 下载并对照同页 `SHA256SUMS.txt` 校验。

## 从源码运行

建议 Node.js 24 LTS 和 npm。网页开发模式与桌面版使用不同的配置存储；体验第三方供应商、系统代理及透明浮窗请运行桌面版。

```sh
git clone https://github.com/git-hubaobao/Live-2D-Nano.git
cd Live-2D-Nano
npm ci
npm run desktop:standalone
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动 Vite 与本地 API，打开 `http://localhost:5173` |
| `npm run typecheck` | 检查 TypeScript 类型 |
| `npm run test:api:mock` | 模拟供应商、网络与桌面 API 测试，不调用付费服务 |
| `npm run build:desktop:win` | 在 Windows 上构建目录版到 `release/` |
| `npm run build:installer:win` | 在 Windows 上生成 x64 安装程序到 `artifacts/` |

## 许可与来源

基于 [Return7-T/nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio) 二次开发。代码采用 [MIT 许可](LICENSE)，角色素材与第三方组件见 [NOTICE](NOTICE.md)。

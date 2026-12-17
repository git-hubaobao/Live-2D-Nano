<p align="center"><img src="desktop/brand/app-icon.png" width="76" alt="PhotoCut"></p>
<h1 align="center">PhotoCut</h1>
<p align="center"><b>把立绘做成会动的桌宠，或一张可以翻面的全息卡片。</b><br>实时面捕、角色定格和离线分享都能在本机完成。</p>
<p align="center">
  <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.2.1/PhotoCut-Setup-1.2.1-x64.exe"><b>下载 Windows x64 安装包 · v1.2.1</b></a>　·　<a href="https://github.com/git-hubaobao/PhotoCut/releases/latest">最新发布</a>　·　<a href="docs/windows.md">使用指南</a>　·　<a href="README.en.md">English</a>
</p>

## 全息卡片工作台

左侧两张是 **胡爆爆** 和 **aespa** 竖卡，右侧是 **A2O** 横卡（1536 × 1024）。三张示例随应用安装，打开就能编辑，无需 API Key。音乐主题卡为非官方演示作品，素材使用说明见 [NOTICE](NOTICE.md)。

<p align="center"><img src="public/presets/cards/hubaobao.webp" width="21%" alt="胡爆爆 · Hu Baobao"> <img src="public/presets/cards/aespa.webp" width="21%" alt="aespa"> <img src="public/presets/cards/A2O.webp" width="47%" alt="A2O"></p>

1. 从顶栏切到 **全息卡片**。示例无需联网。拖动看反光和厚度，滚轮缩放。点一下卡片后，方向键倾斜，F 翻面，R 复位，空格切换旋转。
2. 在角色页调好表情再切回来，点 **用当前角色制卡**。切换只备好定格画面，点击才替换主体。也可 **导入素材**，把整图做成平面卡，或依次指定背景、主体和线稿。同一画布导出的图层可勾选整张画布对齐。
3. 在 **卡面** 改卡名和编号，在 **材质** 调膜色和视差，在 **卡背** 写字或换图。草稿仅保留最近编辑的一张。切换作品前点 **保存** 加入 **我的卡片**。改卡名后保存可重命名，想保留两版请先复制。
4. **导出** 可选正背 PNG、可编辑工程 ZIP 或单文件 HTML。双击 HTML 即可离线查看，接收方能提取可见图层。ZIP 含工程素材和隐藏层，在 **我的卡片 → 打开工程 ZIP** 导入为新卡。分享前请确认素材授权，胡爆爆仅供项目演示。

**AI 制卡 → 一键制卡** 选择一张有权使用的真人照或卡通角色图，卡名和画面要求可留空。确认模型后点「一键生成整卡」。应用依次请求设计卡面、分离人物、补全背景和绘制卡背，4 次图像请求可能分别计费。应用在本地生成主题装饰框、轮廓和可编辑文字，组装并保存为新卡。分步生成仍可单独使用。详见 [Windows 指南](docs/windows.md)。

**展开图层** 在工作台和新导出的离线 HTML 中都可用。正面可见图层按左侧列表顺序从左到右展开，最上层在左。可拖动、缩放检查，点「合拢图层」回到之前的视角。背面用「翻面」查看。展开状态不会写入工程或 PNG。在「卡面」中可将独立文字层放在人物前方或背景上方，并调节文字高度。

![A2O 横卡正面从左到右展开文字、轮廓、主体、装饰框和背景](docs/images/holo-layers.png)

**装饰框** 紧贴主体下方。点击左侧图层可在右侧匹配卡面、换风格、调深度或导入带透明区域的图片。旧卡点「添加主题装饰框」即可补框。切换「星轨」或「日落」背景时，内置框会跟随切换，自定义图片会保留。

**我的卡片** 以相册网格显示，点击封面打开，卡片下方可复制或删除。

## 先让胡爆爆动起来

<p align="center"><img src="docs/images/hubaobao.gif" width="804" alt="胡爆爆在演示模式下眨眼、惊喜、大笑和害羞的实录拼图"></p>
<p align="center"><sub>胡爆爆 · 厚涂精拆版 v3　/　37 个图层　/　工作台演示模式实录</sub></p>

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

在 **API 设置 → 获取模型** 中刷新当前站点的列表。语言模型下拉框保留对话模型（含能看图回答的模型），过滤图像、视频、音频生成和向量等专用模型。保存设置后，重启应用仍可使用这份列表。

- **本地运行**：内置角色、PSD / ZIP 导入导出、光标、面捕和音捕都可以不配置 AI。面捕使用本地 MediaPipe 模型，摄像头画面不发给图像供应商。
- **按需联网**：Live2D 与全息卡片共用 **API 设置**。可选 Google 官方的 Nano Banana 3、OpenAI 官方的 GPT Image 2 / 2.5 / 2.6 或兼容的第三方站点。AI 请求会将相关描述、参考图或原画发给所选服务，可能产生费用。分辨率和模型能力以供应商实际支持为准。
- **自带密钥**：桌面版使用系统加密能力保存密钥。请只连接可信站点，勿将密钥提交到仓库或贴到 Issue。[查看模型、代理与排错说明 →](docs/windows.md#api)

Windows 安装包未做代码签名。请从 [GitHub Releases](https://github.com/git-hubaobao/PhotoCut/releases) 下载并对照同页 `SHA256SUMS.txt` 校验。

## 从源码运行

建议 Node.js 24 LTS 和 npm。网页开发模式与桌面版使用不同的配置存储；体验第三方供应商、系统代理及透明浮窗请运行桌面版。

```sh
git clone https://github.com/git-hubaobao/PhotoCut.git
cd PhotoCut
npm ci
npm run desktop:standalone
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动 Vite 与本地 API，打开 `http://localhost:5173` |
| `npm run test:holo` | 检查卡片工程、渲染和离线播放器 |
| `npm run typecheck` | 检查 TypeScript 类型 |
| `npm run test:api:mock` | 模拟供应商、网络与桌面 API 测试，不调用付费服务 |
| `npm run build:desktop:win` | 在 Windows 上构建目录版到 `release/` |
| `npm run build:installer:win` | 在 Windows 上生成 x64 安装程序到 `artifacts/` |

## 许可与来源

基于 [Return7-T/nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio) 二次开发。代码采用 [MIT 许可](LICENSE)，角色素材与第三方组件见 [NOTICE](NOTICE.md)。

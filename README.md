<h1 align="center"><img src="desktop/brand/app-icon.png" width="32" alt=""> PhotoCut</h1>

<p align="center"><strong>Windows 上的 2D 角色制作与实时面捕工具</strong></p>
<p align="center">
  <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.2.1/v1.2.1.exe"><strong>下载 Windows x64 版</strong></a> · <a href="docs/windows.md">使用指南</a> · <a href="README.en.md">English</a>
</p>

PhotoCut 可以把分层立绘做成虚拟角色，通过摄像头捕捉转头、眨眼和表情，通过麦克风同步口型。直播或录屏时，角色可以在透明浮窗中置顶显示。你也可以定格当前姿态，导出透明图片或制作交互式全息卡片。

![PhotoCut 角色工作台，左侧为面捕设置，右侧显示头部姿态、眼睛和视线参数](docs/images/workbench.png)

## 快速上手

安装后打开 **Live2D 角色**，移动鼠标即可预览角色的视线和转头动作。以下操作均可离线使用。

**制作角色**　从「导入导出」打开分层 PSD 或 PhotoCut 运行包，调整图层顺序、透明度和五官支点。

**同步表情**　在「面捕舱」开启摄像头，正视镜头并点击「校准」。只需要口型时，单独开启「音捕」即可。

**开启桌宠**　在「主播浮窗」中选择「一键启动透明桌宠」。保持主窗口运行，切换应用时浮窗仍会同步角色动作。

**制作全息卡片**　切换到「全息卡片」，选择「用当前角色制卡」或直接导入图片。主体、背景和文字可以分层编辑，反光与视差随观察角度变化。

> **可选的 AI 功能**　[配置 AI 服务](docs/windows.md#api)后，可以根据文字或参考图生成立绘，将单张原画拆成可编辑的图层，或从照片生成卡面和卡背。

## 保存与分享

- **继续编辑**　导出分层 PSD 继续绘制。角色运行包 ZIP 保留图层和绑定参数，卡片工程 ZIP 保留正背面和分层素材。
- **发布图片**　将角色当前表情保存为透明 PNG，用于视频封面或画面叠加。卡片可分别导出正反面图片。
- **分享交互效果**　导出单个 HTML 文件，对方用浏览器离线打开即可旋转、翻面和展开图层，无需安装 PhotoCut。

[开发指南](docs/development.md) · [问题反馈](https://github.com/git-hubaobao/PhotoCut/issues) · [MIT 许可](LICENSE) · [来源与授权](NOTICE.md)

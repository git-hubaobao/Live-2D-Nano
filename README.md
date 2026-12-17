<h1 align="center"><img src="desktop/brand/app-icon.png" width="32" alt=""> PhotoCut</h1>

<p align="center"><strong>Windows 上的 2D 角色制作与实时面捕工具</strong></p>
<p align="center">
  <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.2.1/v1.2.1.exe"><strong>下载 Windows x64 版</strong></a>　·　<a href="docs/windows.md">使用指南</a>　·　<a href="https://github.com/git-hubaobao/PhotoCut/releases/latest">最新版本</a>　·　<a href="README.en.md">English</a>
</p>

用 PhotoCut 制作虚拟角色，在直播或录屏时通过透明浮窗显示。摄像头捕捉转头、眨眼和表情，麦克风驱动口型。你还可以把角色的某个动作定格，导出透明图片或制作交互式全息卡片。

![PhotoCut 角色工作台，左侧为面捕设置，右侧显示头部姿态、眼睛和视线参数](docs/images/workbench.png)

## 快速上手

安装后打开 **Live2D 角色**，移动鼠标即可预览角色的视线和转头动作。以下操作均可离线使用。

| 使用场景 | 操作方式 |
| --- | --- |
| 编辑角色 | 在 **导入导出** 中打开分层 PSD 或 PhotoCut 运行包，调整图层顺序、透明度和五官支点。 |
| 实时面捕 | 在 **面捕舱** 开启摄像头，正视镜头并点击 **校准**。只需要口型时，单独开启 **音捕** 即可。 |
| 桌面浮窗 | 在 **主播浮窗** 中选择 **一键启动透明桌宠**。保持主窗口运行，切换应用时浮窗仍会同步角色动作。 |
| 交互制卡 | 在 **全息卡片** 中选择 **用当前角色制卡**，也可直接导入图片。分别编辑主体、背景和文字，调整反光与视差。 |

**AI 辅助创作**　[配置 AI 服务](docs/windows.md#api)后，可以根据文字或参考图生成立绘，将单张原画拆成可编辑的图层，或从照片生成完整卡面和卡背。

## 保存与分享

- **继续编辑**　导出分层 PSD 继续绘制。角色运行包 ZIP 保留图层和绑定参数，卡片工程 ZIP 保留正背面和分层素材。
- **发布图片**　将角色当前表情保存为透明 PNG，用于视频封面或画面叠加。卡片可分别导出正反面图片。
- **分享交互效果**　导出单个 HTML 文件，对方用浏览器离线打开即可旋转、翻面和展开图层，无需安装 PhotoCut。

[开发指南](docs/development.md) · [反馈问题](https://github.com/git-hubaobao/PhotoCut/issues) · [MIT 许可](LICENSE) · [项目来源与素材说明](NOTICE.md)

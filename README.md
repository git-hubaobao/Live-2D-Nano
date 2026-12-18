<h1 align="center"><img src="desktop/brand/app-icon.png" width="32" alt=""> PhotoCut</h1>

<p align="center"><strong>Live2D 角色制作与全息卡片编辑器</strong></p>
<p align="center">
  <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.3.1/v1.3.1.exe"><strong>下载 Windows x64 版 v1.3.1</strong></a> · <a href="docs/windows.md">使用指南</a> · <a href="docs/PhotoCut-1.3.1-Manual.pdf">图文手册 PDF</a> · <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.3.1/PhotoCut-1.3.1-Manual.html">下载离线手册 HTML</a> · <a href="README.en.md">English</a>
</p>

PhotoCut 可以将分层立绘做成跟随表情和声音的虚拟角色，用于直播、录屏或桌面互动。选好一个表情，还能把它定格成全息卡片，让收到作品的人在浏览器里转动、翻面、逐层查看。

<p align="center">
  <a href="docs/images/workbench.png"><img src="docs/images/workbench.png" width="49%" alt="Live2D 角色工作台，左侧为面捕控制，右侧为实时参数"></a>
  <a href="docs/images/studio-holo.png"><img src="docs/images/studio-holo.png" width="49%" alt="全息卡片工作台，中央展开卡面图层，右侧调节材质"></a>
</p>
<p align="center"><a href="#live2d-角色">角色演示</a> · <a href="#全息卡片">全息制卡演示</a> · <a href="#导出与分享">导出与分享</a></p>

## Live2D 角色

左上角可切换胡爆爆、aespa 和 A2O。后两位是从原版全息卡中心人物绘制的全身 Q 版示例，各有 35 个独立图层。

![aespa 和 A2O 全身角色](docs/images/live-duo.webp)

**试试表情和动作**　选择底部的「光标」，左右移动鼠标，观察角色的视线和转头方向。打开「演示 → 表情」，依次选择「开心」「惊喜」「眨眼」，再从「动作」里选择「歪头」。这段演示无需摄像头。

![角色操作实录，鼠标引导视线，切换开心、惊喜和眨眼，再叠加歪头动作](docs/images/avatar-demo.webp)

- **制作自己的角色**　从「导入导出」打开分层 PSD 或 PhotoCut 运行包。在[图层面板](docs/images/layers.png)调整部件的顺序和透明度，校准头颈与五官支点，再转动角色检查头发和五官的遮挡关系。
- **跟随表情和声音**　在「面捕舱」开启摄像头，保持自然表情并点击「校准」。用平滑度减少抖动，用增益调整动作幅度。只需要说话口型时，可单独开启麦克风「音捕」。
- **用于直播和录屏**　选择「主播浮窗 → 一键启动透明桌宠」。浮窗置顶显示，主窗口在后台同步表情和口型。按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> 切换鼠标穿透，方便操作下方的窗口。

## 全息卡片

**把刚才的表情做成卡片**　切到「全息卡片」，点击「用当前角色制卡」。在「材质」里调高彩虹膜，拖动卡面看反光移动。点击「翻面」查看卡背，再回到正面「展开图层」，就能看清文字、轮廓、主体、装饰框和背景各自的位置。

![制卡操作实录，定格角色，调节彩虹膜，拖动和翻面，展开图层并导出离线交互 HTML](docs/images/holo-demo.webp)

- **试用新版 A2O 横卡**　在左侧「示例卡」选择 A2O，查看九人合照与银蓝装饰框。点击「翻面」查看银色圆环卡背。
- **给卡片签名**　胡爆爆、aespa 和 A2O 三张示例卡各有一款手写签名。选中最上方的「签名」层，在右侧「卡面」修改字样、移动或旋转签名，切换金色、银色或黑色。其他卡片可从图层区[添加签名](docs/windows.md#signature)。
- **从图片开始**　也可以直接「导入素材」，把整张照片做成平面卡，或分别导入主体、背景和线稿。同一画布导出的素材可按整张画布对齐。
- **设计正反面**　选中图层调整位置、大小和深度。文字可以放在人物前方或身后，装饰框可以匹配卡面或导入透明图片。卡背支持独立的图片和文字。
- **调整立体感**　视差决定倾斜时前后景的相对位移，彩虹膜、细闪和轮廓光决定表面的反光效果。展开图层后仍可拖动和缩放，便于检查人物边缘。
- **管理作品**　点击「保存」把作品加入「我的卡片」。从相册打开作品继续编辑，或复制一份尝试不同的配色和构图。

## AI 辅助创作

角色跟随、面捕、手动制卡和导出都可离线使用。[配置 AI 服务](docs/windows.md#api)后，还可以从一段描述、一张参考图或一张照片开始创作。

- **生成立绘与拆件**　用文字和参考图生成角色原画，或直接导入已有原画。快速拆件适合预览，精细拆件适合进一步调整五官和面捕效果。
- **一键制卡**　根据照片或立绘设计卡面，分离主体、补全背景并生成配套卡背。生成后仍可更换装饰框、修改文字和调整各层深度。

## 导出与分享

**发给别人互动**　选择「导出 → 离线交互 HTML」。对方用 Chrome 或 Edge 打开这一个文件，就能旋转、翻面和展开图层，无需安装 PhotoCut。

**用于剪辑或排版**　从「导入导出」保存角色的透明 PNG 快照。卡片可分别导出正背面 PNG，正面还支持 2 倍尺寸。

**保留可编辑工程**　导出分层 PSD 继续绘制，或用角色运行包 ZIP 保留绑定参数。卡片工程 ZIP 可从「我的卡片 → 打开工程 ZIP」重新导入。

[开发指南](docs/development.md) · [问题反馈](https://github.com/git-hubaobao/PhotoCut/issues) · [MIT 许可](LICENSE) · [来源与授权](NOTICE.md)

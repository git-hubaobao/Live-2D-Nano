<h1 align="center"><img src="desktop/brand/app-icon.png" width="32" alt=""> PhotoCut</h1>

<p align="center"><strong>2D avatar creation and real-time face tracking for Windows</strong></p>
<p align="center">
  <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.2.1/v1.2.1.exe"><strong>Download x64</strong></a> · <a href="docs/windows.md">Guide (中文)</a> · <a href="README.md">简体中文</a>
</p>

PhotoCut turns layered artwork into a virtual avatar that mirrors your expressions and lip movements. Use a transparent overlay for livestreams and screen recordings, or capture a pose to make a transparent image or an interactive holographic card.

![PhotoCut with face tracking controls on the left and live head, eye and gaze parameters on the right](docs/images/workbench-en.png)

## Quick start

Select **EN** in the toolbar, open **Live2D** and move the pointer to preview head and eye movements. All of the following features work offline.

**Create an avatar.** Open Export → Import .zip / .psd and choose a layered PSD or a PhotoCut rig bundle. Adjust layer order, opacity and facial landmarks.

**Track expressions.** Open Mocap Pod, enable the camera and select Zero with a neutral expression. For lip sync alone, turn on Mic without the camera.

**Show an overlay.** Choose Overlay → Launch Desktop Pet. Keep the main window open to sync movements while you work in other apps.

**Make a holographic card.** In Holo cards, select Use current pose or import an image. Edit the subject, background and text, then adjust the foil and parallax effects.

> **Optional AI features.** Configure a provider in API Settings to generate artwork from text or a reference, split a flat illustration into editable parts or create both sides of a card from a photo.

## Save and share

- **Keep editing.** Export a layered PSD for painting. A rig ZIP preserves avatar layers and rig settings. A card project ZIP saves both sides and their source assets.
- **Publish an image.** Save the current pose as a transparent PNG for a thumbnail or video overlay. Export the front and back of a card as separate images.
- **Share an interactive view.** Export a single HTML file. Recipients can open it offline in a browser to tilt the card, flip it and explore its layers without installing PhotoCut.

[Development](docs/development.md) · [Report an issue](https://github.com/git-hubaobao/PhotoCut/issues) · [MIT license](LICENSE) · [Credits and artwork terms](NOTICE.md)

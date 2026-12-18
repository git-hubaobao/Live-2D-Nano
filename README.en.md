<h1 align="center"><img src="desktop/brand/app-icon.png" width="32" alt=""> PhotoCut</h1>

<p align="center"><strong>Live2D avatar and holographic card editor</strong></p>
<p align="center">
  <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.3.1/v1.3.1.exe"><strong>Download v1.3.1 for Windows x64</strong></a> · <a href="docs/windows.md">Guide (中文)</a> · <a href="docs/PhotoCut-1.3.1-Manual.pdf">Manual (PDF, Chinese)</a> · <a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.3.1/PhotoCut-1.3.1-Manual.html">Offline manual (HTML, Chinese)</a> · <a href="README.md">简体中文</a>
</p>

PhotoCut turns layered artwork into an avatar that mirrors your expressions and speaks along with you. Use the avatar in a stream, a screen recording or a desktop overlay. Capture a pose as a holographic card that anyone can tilt, flip and explore in a browser.

<p align="center">
  <a href="docs/images/workbench-en.png"><img src="docs/images/workbench-en.png" width="49%" alt="Live2D workspace with tracking controls and real-time parameters"></a>
  <a href="docs/images/studio-holo-en.png"><img src="docs/images/studio-holo-en.png" width="49%" alt="Holographic card editor with the layers expanded and the Effects panel open"></a>
</p>
<p align="center"><a href="#live2d-avatars">Avatar demo</a> · <a href="#holographic-cards">Card demo</a> · <a href="#export-and-share">Export and share</a></p>

## Live2D avatars

Switch between Hu Baobao, aespa and A2O in the upper left. The two new full-body chibi avatars are based on the central figures on the original cards, with 35 layers each.

![aespa and A2O full-body avatars](docs/images/live-duo.webp)

**Try expressions and motion.** Select EN in the toolbar. Choose Cursor and move the pointer from side to side to guide the avatar’s gaze. Open Demo → Expressions and try Happy, Surprised and Wink. Then choose Motions → Tilt. This demo works without a camera.

![Recording of cursor tracking, expression changes and a head tilt in PhotoCut](docs/images/avatar-demo-en.webp)

- **Build your avatar.** Choose Export → Import .zip / .psd to open a layered PSD or a PhotoCut rig bundle. Adjust layer order and opacity, calibrate facial landmarks and turn the head to check how the hair overlaps the face.
- **Track expressions and speech.** In Mocap Pod, enable the camera and select Zero with a neutral expression. Adjust smoothing to reduce jitter and gain to change the range of movement. For lip sync alone, enable Mic without the camera.
- **Record or stream.** Choose Overlay → Launch Desktop Pet. Keep the main window running to sync expressions and lip movements. Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> to toggle click-through so you can work in the window underneath.

## Holographic cards

**Turn that pose into a card.** Open Holo cards and choose Use current pose. Raise Foil in the Effects panel and drag the card to see the reflections shift. Select Flip to see the reverse. Flip back and choose Expand layers to see the type, outline, subject, frame and background separately.

![Recording of pose capture, foil adjustment, tilt, flip, layer expansion and export to offline HTML](docs/images/holo-demo-en.webp)

- **Try the updated A2O sample.** Choose A2O under Samples to see the nine-person group portrait in a silver and blue landscape frame. Select Flip to see the silver ring design on the back.
- **Sign a card.** Hu Baobao, aespa and A2O each have a distinct handwritten signature. Select Signature at the top of the layer list. In the Front panel, edit the lettering, move or rotate it and choose Gold, Silver or Black. For other cards, select Add signature in the layer list.
- **Start with an image.** Use Import to make a flat card from a photo, or supply the subject, background and outline separately. Full-canvas alignment keeps layers from the same canvas in register.
- **Design both sides.** Adjust each layer’s position, scale and depth. Place text in front of or behind the subject. Match the frame to the artwork or import a transparent frame. Add separate artwork and text to the back.
- **Control depth and reflections.** Parallax controls how far the layers shift relative to one another as the card tilts. Tune foil, sparkle and outline lighting. Zoom into the expanded layers to inspect edges.
- **Organize your work.** Choose Save to add a card to My cards. Open it again from the gallery or duplicate it to try a different layout.

## Optional AI tools

Tracking, manual card editing and export work offline. Configure a provider in API Settings to use these additional tools.

- **Generate and split artwork.** Generate Portrait creates artwork from text and an optional reference. Split Layers also accepts existing artwork. Choose fast extraction for previews or detailed extraction for face tracking.
- **Create a full card.** AI studio can design a card from a photo or illustration, isolate the subject, fill in the background and generate a matching reverse. The frame, text and layer depths remain editable.

## Export and share

**Share an interactive view.** Choose Export → Offline HTML. Recipients can open the single file in Chrome or Edge to rotate the card, flip it and expand its layers without installing PhotoCut.

**Use stills in a video or layout.** Save a transparent PNG of the current avatar pose or export either side of a card as a PNG. The front also supports 2× export.

**Keep editing.** Use a layered PSD for painting or a rig ZIP to retain avatar settings. Reopen a card project through My cards → Open project ZIP.

[Development](docs/development.md) · [Report an issue](https://github.com/git-hubaobao/PhotoCut/issues) · [MIT license](LICENSE) · [Credits and artwork terms](NOTICE.md)

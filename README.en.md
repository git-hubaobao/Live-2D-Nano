<p align="center"><img src="desktop/brand/app-icon.png" width="76" alt="PhotoCut"></p>
<h1 align="center">PhotoCut</h1>
<p align="center">Create a face-tracked desktop avatar or a holographic card you can tilt, flip and share offline.<br><br>
<a href="https://github.com/git-hubaobao/PhotoCut/releases/download/v1.2.1/PhotoCut-Setup-1.2.1-x64.exe"><b>Download for Windows x64 · v1.2.1</b></a> · <a href="https://github.com/git-hubaobao/PhotoCut/releases/latest">Latest release</a> · <a href="README.md">简体中文</a></p>

## Holo cards

Edit the **Hu Baobao** and **aespa** portrait cards or the **A2O** landscape card (1536 × 1024) offline. The two music cards are unofficial fan works. See [artwork terms](NOTICE.md).

<p align="center"><img src="public/presets/cards/hubaobao.webp" width="21%" alt="胡爆爆 · Hu Baobao"> <img src="public/presets/cards/aespa.webp" width="21%" alt="aespa"> <img src="public/presets/cards/A2O.webp" width="47%" alt="A2O"></p>

1. Select **Holo cards**. Drag the sample to see the foil change, scroll to zoom or focus the card and use the arrow keys. F flips, R resets and Space toggles rotation. The sample works offline.
2. Set an expression in **Live2D**, switch back and choose **Use current pose** to replace the subject with a still. Alternatively, **Import** a flat illustration or assign individual images to background, subject and outline. Use full-canvas alignment for matching layers.
3. Edit the title, effects and back. The app keeps one active draft. **Save** adds a card to **My cards**. Edit the title and save to rename. Duplicate first to keep two versions.
4. **Export** either face as PNG, a project ZIP for editing, or an interactive HTML file that opens offline. The HTML includes extractable visible layers. ZIP includes hidden layers and source assets. Reopen via **My cards → Open project ZIP**. Use artwork you have permission to share. Hu Baobao is for this demo only.

**AI studio → Full card** accepts one authorized portrait or character illustration. The optional title stays local. Creating a card sends four potentially billable requests to the configured model for a new composition, subject extraction, background reconstruction and a matching reverse. The app adds the themed frame, outline and editable type locally and saves a new card. Resume unfinished stages within this session or use **Individual steps** for manual control.

Use **Expand layers** in the studio or a newly exported HTML file to inspect the visible front layers in 3D, with the topmost on the left. Drag to tilt, zoom to inspect, then collapse to restore the previous view. Use **Flip** for the back. PNGs and projects always retain the assembled card.

![Exploded view of the five front layers of the A2O landscape card](docs/images/holo-layers.png)

Select **Frame** to match the scene, switch designs, adjust depth or import transparent artwork behind the subject. Use **Add themed frame** on older cards. The Orbit and Sunset backgrounds switch built-in frames and preserve imported frames. Select a cover in the **My cards** grid to open a saved card.

## Try it without an API key

<p align="center"><img src="docs/images/hubaobao.gif" width="804" alt="Hu Baobao showing expressions captured in Demo mode"></p>

Install the Windows app and switch to **EN** in the toolbar. Hu Baobao, the built-in 37-layer demo, follows your cursor. Try the expressions and motions in Demo mode, or enable the camera and calibrate with a neutral expression. The Windows installer is unsigned. Compare its SHA-256 hash with `SHA256SUMS.txt` on the release page before running it.

![Workbench and live tracking parameters](docs/images/workbench.png)

- **Track locally.** MediaPipe runs on your device. Use the microphone for lip sync, adjust smoothing and gain, or control individual parameters by hand.
- **Open a desktop pet.** Launch the transparent, always-on-top avatar from Overlay. Keep the workbench open for live sync. Press `Ctrl+Shift+L` to toggle click-through.
- **Bring your own layers.** Import a layered PSD or a runtime ZIP without a key. Tune visibility, opacity, layer order and physics. Export PSD for painting or ZIP to preserve the rig. The WebGL2 renderer does not produce Cubism `.moc3` files.

![Dark workspace and separate hood, drawstring and hair layers](docs/images/layers.png)

## Optional AI tools

| Generate a portrait | Split artwork into layers |
| :---: | :---: |
| ![Portrait prompt and reference](docs/images/generate.png) | ![Layer extraction preview](docs/images/decompose.png) |
| Add a reference and choose 1K, 2K or 8K if supported. | Start with a PNG, JPEG or WebP. Choose fast or detailed extraction at 1K or 2K. |

Refresh the model list in **API settings**. The language picker keeps chat models, including those that can answer questions about images, and filters out dedicated image, video, audio and embedding models. Saving settings keeps the list across restarts.

Live2D and Holo cards share API settings. Choose Google for Nano Banana 3, OpenAI for GPT Image 2, 2.5 or 2.6, or a compatible gateway. Gateways need Gemini generation for Banana 3 or OpenAI Images generation and edits for GPT Image. A chat endpoint alone is insufficient. The desktop app uses OS-backed encryption for saved keys. AI operations send the relevant prompts and images to your provider and may incur charges. Camera tracking does not use the image API.

## Build from source

Use Node.js 24 LTS and npm. Run the desktop app for provider selection, proxy settings and the native transparent window.

```sh
git clone https://github.com/git-hubaobao/PhotoCut.git
cd PhotoCut
npm ci
npm run desktop:standalone
```

| Command | Result |
| --- | --- |
| `npm run dev` | Vite and local API at development time; open `http://localhost:5173` |
| `npm run test:holo` | Card projects, renderer and offline player tests |
| `npm run typecheck` | TypeScript checks |
| `npm run test:api:mock` | Mock provider, network and desktop API tests |
| `npm run build:desktop:win` | Windows application folder in `release/` |
| `npm run build:installer:win` | Windows x64 installer in `artifacts/` |

Based on [Return7-T/nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio). Code: [MIT](LICENSE). See [NOTICE](NOTICE.md) for demo artwork and third-party components.
